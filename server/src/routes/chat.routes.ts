import { Router } from "express";
import { requireAuthMiddleware } from "../middleware/auth.middleware.js";
import { chatLimiter } from "../middleware/rateLimit.middleware.js";
import {
  chat,
  chatStream,
  createConversation,
  getConversations,
  getMessages,
  renameConversation,
  deleteConversation,
} from "../controllers/chat.controller.js";

const router = Router();

// Conversation management endpoints
router.post("/conversations", requireAuthMiddleware, createConversation);
router.get("/conversations", requireAuthMiddleware, getConversations);
router.get("/conversations/:id", requireAuthMiddleware, getMessages);
router.patch("/conversations/:id", requireAuthMiddleware, renameConversation);
router.delete("/conversations/:id", requireAuthMiddleware, deleteConversation);

// Chat response generation endpoints
router.post("/", requireAuthMiddleware, chatLimiter, chat);
router.post("/stream", requireAuthMiddleware, chatLimiter, chatStream);

export default router;
