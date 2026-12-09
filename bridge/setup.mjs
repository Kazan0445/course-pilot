import readline from 'node:readline/promises';
import {stdin,stdout} from 'node:process';
import {createBridge} from './server.mjs';
const prompt=readline.createInterface({input:stdin,output:stdout});
try {
  console.log('Course Pilot: локальный мост. Оставьте это окно открытым.');
  const extensionId=(await prompt.question('ID расширения из browser://extensions (32 буквы): ')).trim();
  prompt.close();
  if(!/^[a-p]{32}$/.test(extensionId))throw Error('Неверный ID расширения');
  const bridge=await createBridge({extensionId});
  await bridge.listen();
  console.log('\nТокен для поля «Подключение» в Course Pilot:\n'+bridge.config.token);
  console.log('\nМост готов. Профили нейросетей добавляются в панели Course Pilot. Остановка: Ctrl+C.');
  for(const event of ['SIGINT','SIGTERM'])process.on(event,async()=>{await bridge.close();process.exit(0);});
} catch(e){prompt.close();console.error(e.message);process.exitCode=1;}
