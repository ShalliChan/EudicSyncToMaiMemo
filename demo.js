// Fixed, fictional examples only. The sync program and its credentials stay outside this site.
const choices = document.querySelectorAll('.rows input');
const reset = document.querySelector('#reset');

function preview() {
  let count = 0;
  for (const choice of choices) {
    if (!choice.dataset.add) continue;
    document.getElementById(choice.dataset.add).hidden = !choice.checked;
    if (choice.checked) count++;
  }
  document.querySelector('#count').textContent = `新增 ${count} 条`;
  const [, , existing, note] = choices;
  document.querySelector('#summary').textContent = [
    existing.checked ? 'wander 已有，跳过重复标题。' : '取消收藏后，词本里的 wander 仍会保留。',
    note.checked ? '笔记中的例句不会同步。' : '',
    count ? '' : '没有新增时不写入。'
  ].join('');
}

function restore() {
  for (const choice of choices) choice.checked = choice.defaultChecked;
  preview();
}

for (const choice of choices) {
  choice.disabled = false;
  choice.addEventListener('change', preview);
}
reset.hidden = false;
reset.addEventListener('click', restore);
restore();
