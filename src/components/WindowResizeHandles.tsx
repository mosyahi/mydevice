import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IS_LINUX } from "../utils/platform";

type ResizeDirection =
  | "North"
  | "South"
  | "East"
  | "West"
  | "NorthEast"
  | "NorthWest"
  | "SouthEast"
  | "SouthWest";

interface ResizeHandleDef {
  direction: ResizeDirection;
  className: string;
}

/**
 * Invisible viewport-fixed resize hit areas for frameless windows on Linux/GTK.
 * Top edge is a 3px strip above titlebar controls; corners stay within the 12px outer padding.
 * z-40 stays above page content/sticky headers and below modals/toasts (z-50).
 */
const RESIZE_HANDLES: ResizeHandleDef[] = [
  { direction: "North", className: "top-0 left-3 right-3 h-[3px] cursor-ns-resize" },
  { direction: "South", className: "bottom-0 left-3 right-3 h-[5px] cursor-ns-resize" },
  { direction: "West", className: "left-0 top-3 bottom-3 w-[5px] cursor-ew-resize" },
  { direction: "East", className: "right-0 top-3 bottom-3 w-[5px] cursor-ew-resize" },
  { direction: "NorthWest", className: "top-0 left-0 w-3 h-3 cursor-nwse-resize" },
  { direction: "NorthEast", className: "top-0 right-0 w-3 h-3 cursor-nesw-resize" },
  { direction: "SouthWest", className: "bottom-0 left-0 w-3 h-3 cursor-nesw-resize" },
  { direction: "SouthEast", className: "bottom-0 right-0 w-3 h-3 cursor-nwse-resize" },
];

export const WindowResizeHandles: React.FC = () => {
  if (!IS_LINUX) return null;

  const startResize = (direction: ResizeDirection) => (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    getCurrentWindow().startResizeDragging(direction).catch(() => {});
  };

  return (
    <>
      {RESIZE_HANDLES.map(({ direction, className }) => (
        <div
          key={direction}
          aria-hidden="true"
          data-resize-direction={direction}
          onMouseDown={startResize(direction)}
          className={`fixed z-40 pointer-events-auto bg-transparent select-none ${className}`}
        />
      ))}
    </>
  );
};
