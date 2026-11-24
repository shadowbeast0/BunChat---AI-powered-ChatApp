function express() {
  const routes = { get: {}, post: {} };
  const app = {
    routes,
    set() {},
    use() {},
    get(path, ...handlers) { routes.get[path] = handlers; },
    post(path, ...handlers) { routes.post[path] = handlers; },
  };
  __ctx.app = app;
  return app;
}
express.json = () => null;
express.static = () => null;
module.exports = express;
