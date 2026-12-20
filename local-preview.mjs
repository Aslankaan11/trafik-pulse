import { createApp } from './server.mjs';

const port = Number(process.env.PORT ?? 54145);
const app = createApp();
const server = app.listen(port, '127.0.0.1');
server.on('listening', () => {
  console.log('Trafik Pulse: http://127.0.0.1:' + server.address().port + '/oyun.html');
  console.log('Sunucu icin bu pencereyi acik tut.');
});
server.on('error', error => {
  console.error('Yerel sunucu baslatilamadi: ' + error.message);
  process.exitCode = 1;
});

