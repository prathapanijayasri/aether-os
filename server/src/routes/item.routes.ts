import { Router } from "express";
import multer from "multer";
import { mkdirSync } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { getAuth } from "@clerk/express";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";
import {
  linkIngestionLimiter,
  retryLimiter,
  uploadLimiter,
} from "../middleware/rateLimit.middleware.js";
import { isPathWithinDirectory, sanitizePdfFilename } from "../utils/fileSecurity.js";
import {
  saveLink,
  uploadFile,
  listItems,
  getItem,
  updateItem,
  assignCollection,
  deleteItem,
  getItemFile,
  retryItem,
} from "../controllers/item.controller.js";

const router = Router();

const uploadRoot = path.resolve(process.cwd(), "uploads");
mkdirSync(uploadRoot, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const { userId } = getAuth(req);
    if (!userId) {
      return cb(Object.assign(new Error("Unauthorized"), { status: 401 }), "");
    }
    const safeUserDir = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const userUploadDir = path.resolve(uploadRoot, safeUserDir);
    if (!isPathWithinDirectory(userUploadDir, uploadRoot)) {
      return cb(Object.assign(new Error("Invalid upload path"), { status: 400 }), "");
    }
    mkdirSync(userUploadDir, { recursive: true });
    cb(null, userUploadDir);
  },
  filename: (_req, file, cb) => {
    const safeFilename = sanitizePdfFilename(file.originalname);
    cb(null, `${randomUUID()}-${safeFilename}`);
  },
});

// Multer stores PDFs locally under server/uploads/<clerk-user-id>.
const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB max
  },
  fileFilter: (_req, file, cb) => {
    // Require both PDF MIME type and .pdf extension (content magic bytes are verified in controller)
    const isPdfMime = file.mimetype === "application/pdf";
    const isPdfExt = path.extname(String(file.originalname || "")).toLowerCase() === ".pdf";
    if (isPdfMime && isPdfExt) {
      cb(null, true);
    } else {
      cb(Object.assign(new Error("Only PDF files are accepted"), { status: 400 }));
    }
  },
});

// ─── All item routes are protected ───────────────────────────────────────────
router.post("/link", requireAuthMiddleware, linkIngestionLimiter, saveLink);
router.post("/upload", requireAuthMiddleware, uploadLimiter, upload.single("file"), uploadFile);
router.post("/:id/retry", requireAuthMiddleware, retryLimiter, retryItem);
router.get("/", requireAuthMiddleware, listItems);
router.get("/:id/file", requireAuthMiddleware, getItemFile);
router.get("/:id", requireAuthMiddleware, getItem);
router.patch("/:id/collection", requireAuthMiddleware, assignCollection);
router.patch("/:id", requireAuthMiddleware, updateItem);
router.delete("/:id", requireAuthMiddleware, deleteItem);

export default router;
