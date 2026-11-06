const config = JSON.parse(document.getElementById('decisions').textContent);
const messages = JSON.parse(document.getElementById('review-messages').textContent);
const loaded = new Set();
for (const details of document.querySelectorAll('details[data-photo]')) {
  let loading = false;
  details.addEventListener('toggle', async () => {
    const id = details.dataset.photo;
    if (!details.open || loading || loaded.has(id)) return;
    loading = true;
    const checkbox = document.getElementById(id), status = document.getElementById(`status-${id}`);
    const pair = details.querySelector('[data-pair]');
    checkbox.checked = false; checkbox.disabled = true; status.textContent = messages.loading;
    pair.replaceChildren(details.querySelector('template').content.cloneNode(true));
    try {
      await Promise.all([...pair.querySelectorAll('img')].map(image => image.decode()));
      loaded.add(id); checkbox.disabled = false; status.textContent = messages.loaded;
    } catch {
      checkbox.checked = false; checkbox.disabled = true; status.textContent = messages.failed;
    } finally { loading = false; }
  });
}
document.getElementById('save').addEventListener('click', () => {
  const decisions = config.decisions.map(row => {
    const checkbox = document.getElementById(row.id);
    return { ...row, decision: loaded.has(row.id) && !checkbox.disabled && checkbox.checked ? 'approve' : 'hold' };
  });
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...config, decisions }, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'appearance-decisions.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
