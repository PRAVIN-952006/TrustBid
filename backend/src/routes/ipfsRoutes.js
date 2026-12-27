import express from "express";
import multer from "multer";
import { uploadAssetBundle } from "../controllers/ipfsController.js";
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_REQUEST,
  createHttpError,
} from "../utils/fileValidation.js";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_PER_REQUEST,
    fields: 10,
  },
});

const uploadFields = upload.fields([
  { name: "image", maxCount: 1 },
  { name: "certificate", maxCount: 1 },
  { name: "inspectionReport", maxCount: 1 },
]);

function handleMultipartUpload(req, res, next) {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return next(
      createHttpError("Content-Type must be multipart/form-data", 400)
    );
  }

  return uploadFields(req, res, (err) => {
    if (!err) {
      return next();
    }

    if (err instanceof multer.MulterError) {
      switch (err.code) {
        case "LIMIT_FILE_SIZE":
          return next(
            createHttpError("File exceeds the maximum allowed size of 5 MB", 400)
          );
        case "LIMIT_FILE_COUNT":
          return next(
            createHttpError(
              `Maximum of ${MAX_FILES_PER_REQUEST} files allowed per request`,
              400
            )
          );
        case "LIMIT_UNEXPECTED_FILE":
          return next(
            createHttpError(
              err.field
                ? `Unexpected or duplicate file field '${err.field}'`
                : "Unexpected or duplicate file field",
              400
            )
          );
        default:
          return next(
            createHttpError(`Invalid multipart upload: ${err.message}`, 400)
          );
      }
    }

    return next(
      createHttpError(
        err.message || "Malformed multipart/form-data payload",
        400
      )
    );
  });
}

// Pin asset image, optional certificate, optional inspection report + ERC-721 metadata JSON
router.post("/upload", handleMultipartUpload, uploadAssetBundle);

export default router;
