// The somebody who hears it: prints each alarm in the window where you started all this.
import { createServer } from 'node:http';

createServer(async (request, response) => {
  let body = '';
  for await (const part of request) body += part;
  for (const { labels, status, annotations } of JSON.parse(body).alerts)
    console.log(
      status === 'firing'
        ? `ALARM: ${labels.alertname}. ${annotations.summary}`
        : `All clear: ${labels.alertname}`,
    );
  response.end();
}).listen(9009);
