import { Request, Response, NextFunction } from "express";
import { getAuth } from "@clerk/express";

/**
 * Middleware to enforce authentication on API routes.
 * Checks if clerk session is valid and throws 401 JSON error if not.
 */
export const requireAuthMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const auth = getAuth(req);
  
  if (!auth.userId) {
    return res.status(401).json({
      success: false,
      error: "Unauthorized: Missing or invalid authentication session",
    });
  }

  next();
};
