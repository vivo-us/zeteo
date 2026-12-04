import { faEllipsis } from "@fortawesome/free-solid-svg-icons";
import type { CSSProperties, ReactNode } from "react";
import { IconAction } from "@/components/IconAction";
import { useEffect, useRef, useState } from "react";
import { Portal } from "@kosmeo-ui/react";

interface PanelActionsMenuProps {
  /** The panel's own actions, shown in a row under the trigger. */
  children: ReactNode;
}

/**
 * A panel's actions behind one "Panel actions" button, for a panel too narrow
 * to show them in its header. The popover is in a portal, as the panel clips
 * what overflows it, and stays mounted while closed: a confirmation an action
 * opened outlives the menu closing behind it.
 */
export const PanelActionsMenu = ({ children }: PanelActionsMenuProps) => {
  const [position, setPosition] = useState<CSSProperties | null>(null);
  const triggerRef = useRef<HTMLSpanElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const open = position !== null;
  const close = () => setPosition(null);

  const toggle = () => {
    if (open) return close();
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      top: rect.bottom + 4,
      right: Math.max(window.innerWidth - rect.right, 0),
    });
  };

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !popoverRef.current?.contains(target)
      ) {
        close();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      triggerRef.current?.querySelector("button")?.focus();
    };
    // The popover is placed once, beside the trigger: it closes rather than
    // drift away from it.
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <span ref={triggerRef} className="z-panel-more">
        <IconAction
          icon={faEllipsis}
          label="Panel actions"
          expanded={open}
          onClick={toggle}
        />
      </span>
      <Portal>
        <div
          ref={popoverRef}
          role="group"
          aria-label="Panel actions"
          className="z-panel-actions-popover"
          style={position ?? undefined}
          hidden={!open}
          // Any action taken closes the menu.
          onClick={close}
        >
          {children}
        </div>
      </Portal>
    </>
  );
};
