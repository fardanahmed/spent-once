// The somebody who hears it: prints each alarm in the window where you started all this.
import { createServer } from 'node:http';

/** The last thing each alarm said. */
export const heard = {};

createServer(async (request, response) => {
  let body = '';
  for await (const part of request) body += part;
  for (const { labels, status, annotations } of JSON.parse(body).alerts) {
    const name = labels.alertname;
    heard[name] = { status, text: annotations.summary };
    console.log(
      status === 'firing'
        ? `ALARM: ${name}. ${annotations.summary}`
        : `All clear: ${name}`,
    );
  }
  response.end();
}).listen(9009);
