(() => {
  try {
    const a=CoursePilotAdapter, s=a.scan();
    if(s.page.questions.length!==3)throw Error('Неверное количество вопросов');
    // Moodle checkboxes with distinct names must form one option set.
    const result={answers:[{id:'q0',fields:[{id:'q0_f0',values:['o1']}]},{id:'q1',fields:[{id:'q1_f0',values:['o0']}]},{id:'q2',fields:[{id:'q2_f0',values:['Готово']}]}]};
    a.apply(s,result);
    if(document.querySelector('input[name=answer]:checked').value!=='actual-value-4')throw Error('Неверный выбор radio');
    if(!document.querySelector('input[name=check1]').checked||document.querySelector('input[name=check2]').checked)throw Error('Неверные checkbox');
    if(document.querySelector('input[name=short]').value!=='Готово')throw Error('Неверный текст');
    document.getElementById('result').textContent='PASS: извлечение 3 вопросов, radio, независимые checkbox, текст и проверка результата.';
    document.title='PASS — Course Pilot';
  }catch(e){document.getElementById('result').textContent='FAIL: '+e.message;document.title='FAIL — Course Pilot';}
})();
