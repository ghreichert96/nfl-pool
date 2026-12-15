"use client";

import Form from "next/form";
import { useEffect } from "react";
import { completeNavigation, startNavigation } from "./navigation-progress";

export function WeekSelector({
  weeks,
  selected,
  preserve = {},
  clientNavigation = false,
  beforeChange,
}: {
  weeks: { week_number: number; label: string }[];
  selected: number;
  clientNavigation?: boolean;
  beforeChange?: () => void;
  preserve?: Record<string, string>;
}) {
  useEffect(() => {
    if (clientNavigation) completeNavigation();
  }, [selected, clientNavigation]);
  const fields = (
    <>
      {Object.entries(preserve).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <select
        key={selected}
        aria-label="Week"
        name="week"
        defaultValue={selected}
        onChange={(event) => {
          beforeChange?.();
          startNavigation();
          event.currentTarget.form?.requestSubmit();
        }}
        className="control-raised min-h-9 rounded-md border px-2 text-xs font-black"
      >
        {weeks.map((week) => (
          <option key={week.week_number} value={week.week_number}>
            Week {week.week_number}
          </option>
        ))}
      </select>
      <button className="sr-only" type="submit">
        Go
      </button>
    </>
  );
  return clientNavigation ? (
    <Form action="" prefetch={false}>
      {fields}
    </Form>
  ) : (
    <form method="get">{fields}</form>
  );
}
