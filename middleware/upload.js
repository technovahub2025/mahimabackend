const multer = require("multer");

// store in memory (for base64 conversion)
const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (req, file, callback) => {
    if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.mimetype)) {
      return callback(new Error("Only JPEG, PNG, WEBP and GIF images are allowed"));
    }
    return callback(null, true);
  },
});

module.exports = upload;
