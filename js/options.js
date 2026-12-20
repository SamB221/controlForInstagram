const form = document.querySelector('form');
// Remove the desktop-only row before collecting the settings to save.
if (mobilePlatform) form.elements.hideSidebar.closest('.setting').remove();
const inputs = Array.from(form.querySelectorAll('input[type="checkbox"]'));
inputs.forEach(input => input.disabled = true);

watchSettings(settings => {
    for (const input of inputs) {
        input.checked = settings[input.name];
    }
    updateForm();
});

form.addEventListener('change', () => {
    updateForm();
    chrome.storage.sync.set(Object.fromEntries(inputs.map(input => [input.name, input.checked])));
});

function updateForm() {
    const inboxOnly = form.elements.inboxOnly.checked;
    document.getElementById('inbox-note').hidden = !inboxOnly;
    for (const input of inputs) {
        input.disabled = (inboxOnly && input.name !== 'inboxOnly' && input.name !== 'grayscale') ||
            (input.name === 'hideSuggestedPosts' && form.elements.hidePosts.checked);
    }
    const active = inputs.some(input => input.checked);
    document.getElementById('c1').classList.toggle('active', active);
}
