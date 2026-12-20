// Keep the original index mapping for preferences saved before named keys.
const legacyKeys = ['reels', 'explore', 'direct', 'grayscale', 'inboxOnly'];
const restrictedFeatures = ['reels', 'explore', 'direct', 'notifications'];

// Keep desktop preferences available even in narrow laptop windows.
const mobilePlatform = /Android|iPhone|iPad|iPod/i.test(globalThis.navigator?.userAgent || '');

function watchSettings(render) {
    let revision = 0;
    function refresh() {
        const requested = ++revision;
        chrome.storage.sync.get(null, data => {
            if (requested !== revision || chrome.runtime.lastError) return;
            const settings = {};
            legacyKeys.forEach((key, index) => {
                settings[key] = data[key] ?? data[index] ?? false;
            });
            for (const key of ['notifications', 'hideSidebar', 'hideStories', 'hidePosts', 'hideSuggestedPosts']) {
                settings[key] = data[key] ?? false;
            }
            if (mobilePlatform) delete settings.hideSidebar;
            render(settings);
        });
    }
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync') refresh();
    });
    refresh();
}
