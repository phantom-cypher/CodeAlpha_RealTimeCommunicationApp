const http = require('node:http');
const { createApp } = require('./src/app');
const { createSocketServer } = require('./src/socket');

const PORT = Number(process.env.PORT) || 3003;
const { app, db } = createApp();

const server = http.createServer(app);
createSocketServer(server, db);

server.listen(PORT, () => {
  console.log(`PulseMeet RTC App running at http://localhost:${PORT}`);
});
