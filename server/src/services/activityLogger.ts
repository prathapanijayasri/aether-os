import Activity, { ActivityAction } from "../models/activity.model.js";

export async function logActivity(
  userId: string,
  action: ActivityAction,
  title: string,
  itemId?: string,
  details?: Record<string, any>
) {
  try {
    await Activity.create({
      userId,
      action,
      title,
      itemId,
      details,
    });
  } catch (err) {
    console.error(`[ActivityLogger] Failed to log activity "${action}":`, err);
  }
}
