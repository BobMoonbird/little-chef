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
  // pantry, shopping list, Groceries
  "add_shopping_cart", "arrow_downward", "arrow_upward", "calendar_add_on", "check_box", "check_box_outline_blank", "cloud_done",
  "event_available", "expand_less", "inventory_2", "ios_share", "phone_iphone", "restaurant", "shopping_cart", "tune",
  // Chef
  "science",
] as const;

export type IconName = (typeof ICONS)[number];
