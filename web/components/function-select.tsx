import type { ComponentProps } from "react";
import { moduleFunctions } from "@/lib/functions";
import { fieldClass, inputClass } from "./styles";

/** Forms have two of these, both with the name that functionsIn() reads. */
export function FunctionSelect({
  label,
  empty = "None",
  options = Object.keys(moduleFunctions),
  ...props
}: { label: string; empty?: string; options?: string[] } & ComponentProps<"select">) {
  return (
    <label className={fieldClass}>
      {label}
      <select name="function" {...props} className={inputClass}>
        <option value="">{empty}</option>
        {Object.entries(moduleFunctions)
          .filter(([key]) => options.includes(key))
          .map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
      </select>
    </label>
  );
}
