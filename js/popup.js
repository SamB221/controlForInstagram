// Firefox for Android opens the toolbar popup as a full page.
if (typeof browser !== 'undefined') {
    browser.runtime.getPlatformInfo().then(({ os }) => {
        if (os === 'android') location.replace('options.html');
    });
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('manage').addEventListener('click', () => {
        chrome.runtime.openOptionsPage();
    });
});
