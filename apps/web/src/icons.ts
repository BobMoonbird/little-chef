/**
 * Every Material Symbol the app uses. The font is loaded with only these icons
 * (vite.config.ts writes the list into index.html), so add a name here before
 * using a new icon.
 */
export const ICONS = [
  "add", "add_photo_alternate", "archive", "arrow_back", "auto_awesome", "chat_bubble", "check", "check_circle", "close",
  "cloud_off", "content_paste", "delete", "description", "edit", "error", "expand_more", "history", "image", "kitchen",
  "link", "list", "lock", "menu_book", "more_time", "more_vert", "notifications", "notifications_active", "open_in_new",
  "pause", "photo_camera", "play_arrow", "priority_high", "push_pin", "refresh", "remove", "restore", "schedule", "search",
  "skillet", "star", "straighten", "sync", "thermostat", "timer", "warning",
] as const;

export type IconName = (typeof ICONS)[number];
