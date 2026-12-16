"use client";

import type { ReactNode, UIEvent } from "react";
import { useLayoutEffect, useRef } from "react";

const headers = [
  "TM",
  "BB",
  "1",
  "2",
  "3",
  "4",
  "5",
  "OU1",
  "OU2",
  "OU3",
  "UD",
  "SD",
  "Comment",
];
const columnWidths = [60, 48, 48, 48, 48, 48, 48, 68, 68, 68, 52, 52, 180];
function columns(doubleSd: boolean) {
  const labels = [...headers],
    widths = [...columnWidths];
  if (doubleSd) {
    labels.splice(-1, 0, "SD B");
    widths.splice(-1, 0, 52);
  }
  return { labels, widths };
}

function GridColumns({ doubleSd }: { doubleSd: boolean }) {
  const { labels: headers, widths: columnWidths } = columns(doubleSd);
  return (
    <colgroup>
      {columnWidths.map((width, index) => (
        <col key={headers[index]} style={{ width }} />
      ))}
    </colgroup>
  );
}

function HeaderRow({
  sdLabel,
  doubleSd,
}: {
  sdLabel: string;
  doubleSd: boolean;
}) {
  const { labels: headers, widths: columnWidths } = columns(doubleSd);
  return (
    <tr>
      {headers.map((label, index) => (
        <th
          key={label}
          style={{ width: columnWidths[index] }}
          className={`border-b border-r border-slate-800 py-2 text-left text-[11px] font-black uppercase text-slate-100 ${index === 0 ? "w-[60px] min-w-[60px] max-w-[60px] bg-slate-950 px-2" : "px-1"}`}
        >
          {label === "SD"
            ? sdLabel + (doubleSd ? " A" : "")
            : label === "SD B"
              ? sdLabel + " B"
              : label}
        </th>
      ))}
    </tr>
  );
}

export function GridPreviewTable({
  children,
  sdLabel = "SD1",
  doubleSd = false,
}: {
  children: ReactNode;
  sdLabel?: string;
  doubleSd?: boolean;
}) {
  const tableWidth = columns(doubleSd).widths.reduce((a, b) => a + b, 0);
  return (
    <div className="overflow-x-auto border-t border-slate-800">
      <table
        className="pool-table grid-pick-table table-fixed border-separate border-spacing-0 text-xs"
        style={{ width: tableWidth }}
      >
        <GridColumns doubleSd={doubleSd} />
        <thead className="bg-slate-950">
          <HeaderRow doubleSd={doubleSd} sdLabel={sdLabel} />
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function StickyGridTable({
  children,
  sdLabel = "SD1",
  doubleSd = false,
}: {
  children: ReactNode;
  sdLabel?: string;
  doubleSd?: boolean;
}) {
  const tableWidth = columns(doubleSd).widths.reduce((a, b) => a + b, 0);
  const headerRef = useRef<HTMLTableElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const header = document.querySelector("[data-sticky-page-header]");
    if (!header) return;
    const update = () =>
      frameRef.current?.style.setProperty(
        "--table-sticky-top",
        `${parseFloat(getComputedStyle(header).top) + header.getBoundingClientRect().height}px`,
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const syncHeader = (event: UIEvent<HTMLDivElement>) => {
    if (headerRef.current)
      headerRef.current.style.transform = `translateX(-${event.currentTarget.scrollLeft}px)`;
  };
  return (
    <div ref={frameRef}>
      <div className="sticky top-[var(--table-sticky-top,93px)] z-20 overflow-hidden border-t border-slate-800 bg-slate-950 sm:top-[var(--table-sticky-top,101px)]">
        <table
          ref={headerRef}
          className="pool-table grid-pick-table table-fixed border-separate border-spacing-0 text-xs"
          style={{ width: tableWidth }}
        >
          <GridColumns doubleSd={doubleSd} />
          <thead>
            <HeaderRow doubleSd={doubleSd} sdLabel={sdLabel} />
          </thead>
        </table>
        <div
          className="absolute inset-y-0 left-0 flex items-center border-r border-b border-slate-800 bg-slate-950 px-2 text-left text-[11px] font-black text-slate-100"
          style={{ width: columnWidths[0] }}
        >
          TM
        </div>
      </div>
      <div className="overflow-x-auto overscroll-y-auto" onScroll={syncHeader}>
        <table
          className="pool-table grid-pick-table table-fixed border-separate border-spacing-0 text-xs"
          style={{ width: tableWidth }}
        >
          <GridColumns doubleSd={doubleSd} />
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}
