const config = JSON.parse(document.getElementById('decisions').textContent);
document.getElementById('save').addEventListener('click', () => {
  const decisions = config.decisions.map(row => ({ ...row, decision: document.getElementById(row.id).checked ? 'approve' : 'hold' }));
  const url = URL.createObjectURL(new Blob([JSON.stringify({ ...config, decisions }, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'appearance-decisions.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
