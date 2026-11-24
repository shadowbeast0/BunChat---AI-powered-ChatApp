function multer(options) {
  const storage = (options && options.storage) || {};
  return {
    single: (field) => (req, _res, next) => {
      const file = req.__files && req.__files[field];
      if (!file) return next();
      const info = { originalname: file.name || "upload", mimetype: file.type || "" };
      const finish = (_err, filename) => {
        req.file = { ...info, filename, size: file.size };
        __ctx.uploads.push({ filename, file });
        next();
      };
      if (typeof storage.filename === "function") storage.filename(req, info, finish);
      else finish(null, info.originalname);
    },
  };
}
multer.diskStorage = (opts) => opts;
module.exports = multer;
