import { Empty } from "../ui";
import type { IconName } from "../icons";

/** Tabs whose features arrive in later phases. */
export function Later({ title, icon, text }: { title: string; icon: IconName; text: string }) {
  return (
    <>
      <div className="top">
        <h1>{title}</h1>
      </div>
      <Empty icon={icon}>{text}</Empty>
    </>
  );
}
