const base = (p) => String(p).split(/[\/]/).pop();
module.exports = {
  existsSync: () => true,
  mkdirSync: () => {},
  unlinkSync: (p) => { __ctx.deletes.push(base(p)); },
};
