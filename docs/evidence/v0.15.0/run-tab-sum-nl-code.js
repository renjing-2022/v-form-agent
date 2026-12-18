// form.onFormDataChange
const groups = [
  { fields: ['q_cog_1', 'q_cog_2'], total: 'totalScore1' },
  { fields: ['q_sense_1', 'q_sense_2'], total: 'totalScore2' },
  { fields: ['q_emo_1', 'q_emo_2'], total: 'totalScore3' }
];
const formRef = this;
groups.forEach(group => {
  let sum = 0;
  group.fields.forEach(name => {
    const val = formRef.getFieldValue(name);
    const num = Number(val);
    if (!Number.isNaN(num)) {
      sum += num;
    }
  });
  const totalWidget = formRef.getWidgetRef(group.total);
  if (totalWidget) {
    totalWidget.setWidgetOption('textContent', '合计: ' + sum);
  }
});