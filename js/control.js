const inboxRoutes = new Set(['direct', 'p', 'accounts', 'challenge']);
const sidebarLabels = new Set(['Home', 'Instagram', 'Search', 'Notifications']);
const mainSelector = ':is(main, [role="main"])';
const articleSelector = ':is(article, [role="article"])';
const feedItemSelector = mainSelector + ' :is(article, [role="article"], [role="feed"])';
const navigationFeatures = new Map([
    ['Reels', 'reels'], ['Explore', 'explore'], ['Direct', 'direct'],
    ['Messages', 'direct'], ['Messenger', 'direct']
]);
const controls = 'a, button, [role="button"], [role="link"]';
const candidates = controls + ', audio, video, .cfi-disabled';
const pausedMedia = new Set();
let settings;
let blocked = false;
let lastPath;

function route(url) {
    if (/^\/accounts\/activity(?:\/|$)/.test(url.pathname)) return 'notifications';
    const segment = url.pathname.split('/')[1];
    return segment === 'reel' ? 'reels' : segment;
}

function restricted(feature) {
    if (settings.inboxOnly) return feature === 'reels' || feature === 'explore' || feature === 'notifications';
    return restrictedFeatures.includes(feature) && settings[feature];
}

function notificationControl(control) {
    if (!restricted('notifications') || control.closest(articleSelector + ', dialog, [role="dialog"]')) return false;
    if (control.matches('a[href]')) {
        try {
            const url = new URL(control.getAttribute('href'), document.baseURI);
            if (/^(?:.+\.)?instagram\.com$/.test(url.hostname) && route(url) === 'notifications') return true;
        } catch {
            // An icon-only control may have no usable destination.
        }
    }
    const icon = control.querySelector('svg');
    return [control.getAttribute('aria-label'), icon?.getAttribute('aria-label'), icon?.textContent]
        .some(label => label && /^notifications(?:$|[, :](?:\s*\d+.*)?$)/i.test(label.trim()));
}

function disabled(control) {
    if (control.matches('a[href]')) {
        try {
            const url = new URL(control.getAttribute('href'), document.baseURI);
            // Feed videos can be wrapped in individual Reel links.
            if (location.pathname === '/' && /^\/reels?\/[^/]+/.test(url.pathname) &&
                control.closest(feedItemSelector)) {
                return false;
            }
            if (/^(?:.+\.)?instagram\.com$/.test(url.hostname) && restricted(route(url))) {
                return true;
            }
        } catch {
            // Ignore malformed links.
        }
    }
    // Compact navigation may expose icon buttons without a destination URL.
    const navigation = control.closest('nav, [role="navigation"], header, [role="banner"]');
    if (!settings.inboxOnly && !navigation) return false;
    if (control.closest(articleSelector + ', dialog, [role="dialog"]')) return false;
    const icon = control.querySelector('svg');
    const label = control.getAttribute('aria-label') || icon?.getAttribute('aria-label') || icon?.textContent.trim();
    return (settings.inboxOnly && sidebarLabels.has(label)) ||
        (!!navigation && restricted(navigationFeatures.get(label)));
}

// Some ads omit the timestamp. Stop at the menu's header container and
// never search the entire post, where a caption could contain the same text.
const postHeaders = new WeakMap();
const filteredLabels = new Set(['Ad', 'Sponsored', 'Suggested for you']);
function matchesPostFilter(article) {
    postHeaders.delete(article);
    const menu = article.querySelector('[aria-label="More options" i]');
    let header = article.querySelector('header, [role="banner"]');
    if (!header && menu) {
        header = menu.parentElement;
        while (header && header !== article &&
            !header.querySelector('time, a[href], img, [aria-label="Ad"], [aria-label="Sponsored"]') &&
            !Array.from(header.querySelectorAll('span, div, small')).some(node =>
                !node.childElementCount && filteredLabels.has(node.textContent.trim()))) {
            header = header.parentElement;
        }
    }
    if (!header || header === article) return false;
    postHeaders.set(article, header);
    for (const label of header.querySelectorAll('span, div, small, [aria-label]')) {
        if (label.closest('a[href], time, button, [role="button"]')) continue;
        const text = label.childElementCount ? '' : label.textContent.trim();
        if (filteredLabels.has(text) || filteredLabels.has(label.getAttribute('aria-label'))) return true;
    }
    return false;
}

function filteringSuggestions() {
    return location.pathname === '/' && settings?.hideSuggestedPosts &&
        !settings.hidePosts && !settings.inboxOnly;
}

const markerPattern = /^(?:suggested posts|you['’]re all caught up[.!]?)$/i;
const markerSelector = 'span, h1, h2, h3, h4, p, strong, div, [role="heading"]';
function isMarker(node) {
    return node?.matches?.(markerSelector) && node.childElementCount === 0 &&
        markerPattern.test(node.textContent.trim());
}
function containsMarker(node) {
    return isMarker(node) || markerPattern.test(node.textContent.trim()) ||
        (/suggested posts|all caught up/i.test(node.textContent) &&
            Array.from(node.querySelectorAll(markerSelector)).some(isMarker));
}
const outsideFeed = 'aside, nav, dialog, [role="dialog"], [role="complementary"]';
let suggestionHeading;
let cutoff;
let suggestionFeed;
let suggestionNote;
const loaderSelector = '[role="progressbar"], [aria-label^="Loading" i], [alt^="Loading" i], svg:has(title)';
const hiddenLoaders = new Set();

function updateLoader(element) {
    const loader = element.matches(loaderSelector) &&
        (!element.matches('svg:has(title)') || element.matches('[role="progressbar"], [aria-label^="Loading" i]') ||
            /^Loading[.…]*$/i.test(element.querySelector('title').textContent.trim()));
    const hide = !!(loader && afterSuggestionHeading(element) && !element.closest(articleSelector + ', footer'));
    element.classList.toggle('cfi-suggestion-loader', hide);
    if (hide) hiddenLoaders.add(element);
    else hiddenLoaders.delete(element);
}

function findSuggestionBoundary() {
    // Instagram can clone a complete feed row, including our injected note.
    for (const note of document.querySelectorAll('.cfi-suggestion-note')) {
        if (note !== suggestionNote && note.matches('.cfi-suggestion-note')) note.remove();
    }
    for (const loader of hiddenLoaders) loader.classList.remove('cfi-suggestion-loader');
    hiddenLoaders.clear();
    suggestionHeading?.classList.remove('cfi-suggestion-heading');
    suggestionHeading = undefined;
    cutoff = undefined;
    suggestionFeed = undefined;
    if (!filteringSuggestions()) {
        suggestionNote?.remove();
        return;
    }

    // Mobile can put the notice and the recommendations in separate lists.
    // Ignore captions, comments, and dialogs that happen to use the same words.
    let caughtUp;
    for (const node of document.querySelectorAll(markerSelector)) {
        if (!isMarker(node) || node.closest(outsideFeed + ', ' + articleSelector + ', footer')) continue;
        if (!node.closest(mainSelector + ', [role="feed"]')) continue;
        if (/^suggested posts$/i.test(node.textContent.trim())) {
            suggestionHeading = node;
            break;
        }
        caughtUp ??= node;
    }
    cutoff = caughtUp || suggestionHeading;
    if (!cutoff) {
        suggestionNote?.remove();
        return;
    }
    suggestionFeed = cutoff.closest(mainSelector) || cutoff.closest('[role="feed"]');
    suggestionHeading?.classList.add('cfi-suggestion-heading');
    if (!suggestionNote) {
        suggestionNote = document.createElement('span');
        suggestionNote.className = 'cfi-suggestion-note';
        suggestionNote.textContent = 'Suggested posts have been turned off by Control for Instagram.';
    }
    // Keep the endpoint fixed even if another heading arrives further down.
    const detail = caughtUp?.parentElement.nextElementSibling;
    const anchor = detail && /^you['’]ve seen all new posts/i.test(detail.textContent.trim())
        ? detail : cutoff;
    if (anchor.nextElementSibling !== suggestionNote) anchor.after(suggestionNote);
    suggestionFeed.querySelectorAll(loaderSelector).forEach(updateLoader);
}

function afterSuggestionHeading(article) {
    return suggestionFeed?.contains(article) &&
        !article.closest(outsideFeed) &&
        !!(cutoff.compareDocumentPosition(article) & Node.DOCUMENT_POSITION_FOLLOWING);
}

// Leave scroll anchoring to the browser, including when Instagram recycles
// posts above the viewport. Never measure or reposition the feed here.
function updatePosts(articles, changedMedia) {
    const enabled = filteringSuggestions();
    for (const article of articles) {
        if (!article.isConnected) continue;
        const tail = enabled && !!afterSuggestionHeading(article);
        const hide = enabled && !tail && !!article.closest(mainSelector) &&
            !article.closest(outsideFeed) && matchesPostFilter(article);
        if (article.classList.contains('cfi-filtered-post') === hide &&
            article.classList.contains('cfi-suggestion-tail') === tail) continue;
        article.classList.toggle('cfi-filtered-post', hide);
        article.classList.toggle('cfi-suggestion-tail', tail);
        if (changedMedia) {
            article.querySelectorAll('audio, video').forEach(media => changedMedia.add(media));
        }
    }
}

function mediaHidden(media) {
    if (filteringSuggestions() && media.closest('.cfi-filtered-post, .cfi-suggestion-tail')) return true;
    if (blocked) return !!media.closest(mainSelector);
    return location.pathname === '/' && settings?.hidePosts &&
        !!media.closest(feedItemSelector) &&
        !media.closest('[role="dialog"], dialog');
}

function pauseIfBlocked(media) {
    if (!media.paused && mediaHidden(media)) {
        pausedMedia.add(media);
        media.pause();
    }
}

function updateElement(element) {
    if (element.matches('audio, video')) {
        pauseIfBlocked(element);
    } else {
        element.classList.toggle('cfi-disabled', notificationControl(element) || disabled(element));
    }
}

function applyPage() {
    if (!settings || !document.documentElement) return;
    const feature = route(location);
    if (settings.inboxOnly && !inboxRoutes.has(feature)) {
        location.replace('https://www.instagram.com/direct/');
        return;
    }

    // Never restart media from a page the user has left.
    if (lastPath !== location.pathname) pausedMedia.clear();
    lastPath = location.pathname;
    blocked = restricted(feature);
    const classes = document.documentElement.classList;
    classes.toggle('cfi-grayscale', settings.grayscale);
    classes.toggle('cfi-blocked', blocked);
    const home = location.pathname === '/';
    classes.toggle('cfi-hide-sidebar', home && settings.hideSidebar);
    classes.toggle('cfi-hide-stories', home && settings.hideStories);
    classes.toggle('cfi-hide-posts', home && settings.hidePosts);
    findSuggestionBoundary();
    updatePosts(document.querySelectorAll(filteringSuggestions()
        ? mainSelector + ' ' + articleSelector + ', .cfi-filtered-post, .cfi-suggestion-tail' : '.cfi-filtered-post, .cfi-suggestion-tail'));
    document.querySelectorAll(candidates).forEach(updateElement);
    resumeVisibleMedia();
}

function resumeVisibleMedia() {

    if (!blocked) {
        for (const media of pausedMedia) {
            if (mediaHidden(media)) continue;
            pausedMedia.delete(media);
            if (media.isConnected && media.paused) media.play().catch(() => {});
        }
    }
}

document.addEventListener('play', event => pauseIfBlocked(event.target), true);
document.addEventListener('click', event => {
    if (event.target.closest('.cfi-disabled')) {
        event.preventDefault();
        event.stopImmediatePropagation();
    }
}, true);

new MutationObserver(records => {
    if (!settings) return;
    if (lastPath !== location.pathname) {
        applyPage();
        return;
    }
    const changed = new Set();
    const posts = new Set();
    const filter = filteringSuggestions();
    let boundaryChanged = filter && (cutoff && !cutoff.isConnected ||
        suggestionHeading && !suggestionHeading.isConnected);
    for (const loader of hiddenLoaders) {
        if (!loader.isConnected) hiddenLoaders.delete(loader);
    }
    for (const record of records) {
        const target = record.type === 'characterData' ? record.target.parentElement : record.target;
        if (filter) {
            if (cutoff && record.type === 'attributes' &&
                (hiddenLoaders.has(target) || target.matches(loaderSelector))) updateLoader(target);
            if (target === cutoff || target === suggestionHeading || isMarker(target)) boundaryChanged = true;
            const post = target?.closest?.(articleSelector);
            if (post) {
                const header = postHeaders.get(post);
                if (!header || !post.contains(header) || header.contains(target) || target.contains(header)) {
                    posts.add(post);
                }
            }
        }
        if (record.type === 'characterData') continue;
        const parent = target.closest?.(controls);
        if (parent) changed.add(parent);
        for (const node of record.addedNodes) {
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            if (filter) {
                if (cutoff) {
                    if (node.matches(loaderSelector) || hiddenLoaders.has(node)) updateLoader(node);
                    node.querySelectorAll(loaderSelector).forEach(updateLoader);
                }
                if (node !== suggestionNote && (containsMarker(node) ||
                    node.matches('.cfi-suggestion-note') || node.querySelector('.cfi-suggestion-note'))) {
                    boundaryChanged = true;
                }
                if (node.matches(articleSelector)) posts.add(node);
                node.querySelectorAll(articleSelector).forEach(post => posts.add(post));
            }
            if (node.matches(candidates)) changed.add(node);
            node.querySelectorAll(candidates).forEach(element => changed.add(element));
        }
    }
    if (boundaryChanged) {
        const previous = cutoff;
        findSuggestionBoundary();
        if (previous || cutoff) {
            document.querySelectorAll(mainSelector + ' ' + articleSelector + ', .cfi-suggestion-tail').forEach(post => posts.add(post));
        }
    }
    if (posts.size) updatePosts(posts, changed);
    changed.forEach(updateElement);
    if (posts.size) resumeVisibleMedia();
    for (const media of pausedMedia) {
        if (!media.isConnected) pausedMedia.delete(media);
    }
}).observe(document, {
    subtree: true, childList: true, characterData: true, attributeFilter: ['href', 'aria-label', 'role']
});

window.navigation?.addEventListener('currententrychange', applyPage);
window.addEventListener('popstate', applyPage);
window.addEventListener('pageshow', applyPage);
watchSettings(value => {
    settings = value;
    applyPage();
});
