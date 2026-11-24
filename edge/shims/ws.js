class WebSocketServer {
  on(event, handler) {
    if (event === "connection") __ctx.onConnection = handler;
  }
}
module.exports = { WebSocketServer };
