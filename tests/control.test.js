const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function tab(path, data, userAgent = '') {
    const events = {};
    const classes = new Set();
    const elements = [];
    const location = { pathname: path, replace(url) { this.redirect = url; } };
    const context = vm.createContext({
        navigator: { userAgent }, URL, location, Node: { ELEMENT_NODE: 1 },
        window: { addEventListener(name, fn) { events[name] = fn; } },
        document: {
            baseURI: 'https://www.instagram.com/',
            documentElement: { classList: { toggle(name, on) {
                if (on) classes.add(name);
                else classes.delete(name);
            } } },
            querySelectorAll: selector => selector === '.cfi-suggestion-note' ? [] : elements,
            addEventListener(name, fn) { events[name] = fn; }
        },
        MutationObserver: class {
            constructor(fn) { events.mutate = fn; }
            observe() {}
        },
        chrome: {
            runtime: {},
            storage: {
                sync: { get: (_, callback) => callback(data) },
                onChanged: { addListener(fn) { events.change = fn; } }
            }
        }
    });
    for (const file of ['settings', 'control']) {
        vm.runInContext(fs.readFileSync(__dirname + '/../js/' + file + '.js', 'utf8'), context);
    }
    return { events, classes, location, elements, save(values) {
        Object.assign(data, values);
        events.change({}, 'sync');
    } };
}

test('legacy settings, named overrides and reused main on navigation', () => {
    const page = tab('/reel/abc/', { 0: true, 3: true });
    assert.ok(page.classes.has('cfi-blocked'));
    page.location.pathname = '/';
    page.events.popstate();
    assert.deepEqual([...page.classes], ['cfi-grayscale']);
    page.save({ reels: false, grayscale: false });
    page.location.pathname = '/reels';
    page.events.mutate([]);
    assert.equal(page.classes.size, 0);
});

test('late links and changed destinations match Instagram route segments only', () => {
    const page = tab('/', { reels: true });
    const link = {
        nodeType: 1, matches: selector => selector.includes('a[') || selector.startsWith('a,'),
        getAttribute: () => link.href, querySelectorAll: () => [],
        closest: () => null,
        classList: { toggle: (_, value) => link.disabled = value }
    };
    for (const href of ['/reel/abc/', '/reels?x', '/reelsfan/', 'https://example.com/reels/']) {
        link.href = href;
        page.events.mutate([{ target: {}, addedNodes: [link] }]);
        assert.equal(link.disabled, ['/reel/abc/', '/reels?x'].includes(href));
    }
    link.href = '/reels/';
    page.events.mutate([{ target: { closest: () => link }, addedNodes: [] }]);
    assert.ok(link.disabled);
});

test('Remove Reels leaves homepage post videos interactive while blocking Reels navigation', () => {
    const page = tab('/', { reels: true });
    const link = {
        matches: selector => selector === 'a[href]',
        getAttribute: () => link.href,
        closest: selector => selector.includes('article') ? {} : null,
        classList: { toggle: (_, value) => link.disabled = value }
    };
    page.elements.push(link);
    for (const href of ['/reel/abc/', '/reels/abc/', '/reels/']) {
        link.href = href;
        page.events.popstate();
        assert.equal(link.disabled, href === '/reels/');
    }
    link.href = '/reel/abc/';
    page.location.pathname = '/profile/';
    page.events.popstate();
    assert.equal(link.disabled, true);
    page.location.pathname = '/';
    page.events.popstate();
    assert.equal(link.disabled, false);
});

test('inbox only redirects with replace and allows direct and shared posts', () => {
    for (const path of ['/direct', '/direct/t/123/', '/p/abc/', '/accounts/login/', '/challenge/']) {
        assert.equal(tab(path, { inboxOnly: true }).location.redirect, undefined);
    }
    assert.equal(tab('/explore/', { inboxOnly: true }).location.redirect,
        'https://www.instagram.com/direct/');
});

test('late playback resumes once on unblock and never on navigation away', () => {
    const page = tab('/reels/', { reels: true });
    let plays = 0;
    const media = {
        isConnected: true, paused: false, closest: () => true,
        pause() { this.paused = true; },
        async play() { plays++; }
    };
    page.events.play({ target: media });
    assert.ok(media.paused);
    page.save({ reels: false });
    page.save({ grayscale: true });
    assert.equal(plays, 1);
    page.save({ reels: true });
    media.paused = false;
    page.events.play({ target: media });
    page.location.pathname = '/';
    page.events.popstate();
    assert.equal(plays, 1);
});

test('both forms migrate old settings and keep grayscale independent of inbox only', () => {
    for (const file of ['popup.html', 'options.html']) {
        const html = fs.readFileSync(__dirname + '/../' + file, 'utf8');
        const inputs = Array.from(html.matchAll(/<input [^>]*name="(\w+)"/g), match => ({ name: match[1] }));
        let change, saved;
        const form = {
            elements: Object.fromEntries(inputs.map(input => [input.name, input])),
            querySelectorAll: () => inputs,
            addEventListener: (_, fn) => change = fn
        };
        const context = vm.createContext({
            document: {
                querySelector: () => form,
                getElementById: () => ({ classList: { toggle() {} } }),
                addEventListener() {}
            },
            chrome: { runtime: {}, storage: {
                sync: {
                    get: (_, fn) => fn({ 0: true, 3: true }),
                    set: data => saved = { ...data }
                },
                onChanged: { addListener() {} }
            } }
        });
        for (const [, script] of html.matchAll(/<script src="([^"]+)"/g)) {
            vm.runInContext(fs.readFileSync(__dirname + '/../' + script, 'utf8'), context);
        }
        assert.ok(form.elements.reels.checked);
        form.elements.direct.checked = true;
        form.elements.hidePosts.checked = true;
        form.elements.inboxOnly.checked = true;
        change({ target: form.elements.inboxOnly });
        assert.deepEqual(saved, { notifications: false, reels: true, explore: false, direct: true, grayscale: true, inboxOnly: true,
            hideSidebar: false, hideStories: false, hidePosts: true, hideSuggestedPosts: false });
        for (const input of inputs) {
            assert.equal(input.disabled, !['inboxOnly', 'grayscale'].includes(input.name));
        }
        form.elements.grayscale.checked = false;
        change();
        assert.equal(saved.inboxOnly, true);
        assert.equal(saved.grayscale, false);
        form.elements.inboxOnly.checked = false;
        change();
        assert.ok(form.elements.hideSuggestedPosts.disabled);
        assert.ok(saved.reels && saved.direct && saved.hidePosts);
        assert.equal(saved.inboxOnly, false);
        assert.equal(saved.direct, true);
        form.elements.hidePosts.checked = false;
        change();
        assert.ok(inputs.every(input => !input.disabled));
    }
});

test('homepage filters are independent and clear on navigation', () => {
    const page = tab('/', { hideSidebar: true, hideStories: true });
    assert.deepEqual([...page.classes], ['cfi-hide-sidebar', 'cfi-hide-stories']);
    page.save({ hideStories: false, hidePosts: true });
    assert.deepEqual([...page.classes], ['cfi-hide-sidebar', 'cfi-hide-posts']);
    page.save({ hideStories: true });
    for (const path of ['/p/123/', '/profile/', '/direct/inbox/', '/stories/user/']) {
        page.location.pathname = path;
        page.events.mutate([]);
        assert.equal(page.classes.size, 0);
        page.location.pathname = '/';
        page.events.popstate();
        assert.equal(page.classes.size, 3);
    }
});

test('hidden feed media stays paused until posts are restored', () => {
    const page = tab('/', { hidePosts: true });
    const video = {
        isConnected: true, paused: false,
        closest: selector => selector.includes('main'),
        pause() { this.paused = true; },
        async play() { this.paused = false; }
    };
    page.events.play({ target: video });
    page.save({ hideSidebar: true });
    assert.ok(video.paused);
    page.save({ hidePosts: false });
    assert.equal(video.paused, false);
});

test('mobile navigation buttons respect restrictions without disabling post actions', () => {
    const page = tab('/', { reels: true, direct: true });
    const button = {
        matches: () => false,
        getAttribute: () => button.label,
        querySelector: () => null,
        closest: selector => selector.includes('navigation') || button.inPost,
        classList: { toggle: (_, value) => button.disabled = value }
    };
    page.elements.push(button);
    for (const label of ['Reels', 'Messages', 'Explore']) {
        button.label = label;
        page.events.popstate();
        assert.equal(button.disabled, label !== 'Explore');
    }
    button.label = 'Messages';
    button.inPost = true;
    page.events.popstate();
    assert.equal(button.disabled, false);
});


test('Android ignores the desktop sidebar preference and leaves it out of sync writes', () => {
    const userAgent = 'Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0';
    const page = tab('/', { hideSidebar: true, hideStories: true }, userAgent);
    assert.deepEqual([...page.classes], ['cfi-hide-stories']);
    for (const file of ['options.html', 'popup.html']) {
        const html = fs.readFileSync(__dirname + '/../' + file, 'utf8');
        const inputs = Array.from(html.matchAll(/<input [^>]*name="(\w+)"/g), match => ({ name: match[1] }));
        let change, saved;
        const elements = Object.fromEntries(inputs.map(input => [input.name, input]));
        elements.hideSidebar.closest = () => ({ remove() { delete elements.hideSidebar; } });
        const form = {
            elements, querySelectorAll: () => Object.values(elements),
            addEventListener: (_, fn) => change = fn
        };
        const context = vm.createContext({
            navigator: { userAgent },
            document: { querySelector: () => form, getElementById: () => ({ classList: { toggle() {} } }) },
            chrome: { runtime: {}, storage: {
                sync: { get: (_, fn) => fn({ hideSidebar: true }), set: data => saved = data },
                onChanged: { addListener() {} }
            } }
        });
        for (const script of ['settings', 'options']) {
            vm.runInContext(fs.readFileSync(__dirname + '/../js/' + script + '.js', 'utf8'), context);
        }
        assert.equal(elements.hideSidebar, undefined);
        elements.hideStories.checked = true;
        change();
        assert.equal(saved.hideStories, true);
        assert.ok(!('hideSidebar' in saved));
    }
});

test('Remove Notifications hides activity links and icons while preserving likes and account settings', () => {
    const page = tab('/accounts/activity/', { notifications: true });
    assert.ok(page.classes.has('cfi-blocked'));
    const button = {
        matches: selector => selector === 'a[href]' && !!button.href,
        closest: () => null,
        getAttribute: name => name === 'href' ? button.href : button.label,
        querySelector: () => ({ getAttribute: () => button.icon }),
        classList: { toggle(name, value) { button[name] = value; } }
    };
    page.elements.push(button);
    page.location.pathname = '/accounts/notifications/';
    for (const icon of ['Notifications', 'Like']) {
        button.icon = icon;
        page.events.popstate();
        assert.equal(button['cfi-disabled'], icon === 'Notifications');
        assert.ok(!page.classes.has('cfi-blocked'));
    }
    button.label = 'Notifications, 2 unread';
    page.events.popstate();
    assert.ok(button['cfi-disabled']);
    button.label = null;
    button.href = '/accounts/activity/';
    page.events.popstate();
    assert.ok(button['cfi-disabled']);
    page.save({ notifications: false });
    assert.equal(button['cfi-disabled'], false);
});
