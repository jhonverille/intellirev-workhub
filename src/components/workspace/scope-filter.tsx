import { Field } from "@/components/forms/field";
import { Select } from "@/components/ui/select";

export type Scope = "everyone" | "mine";

/** Switches a list between the whole workspace and this member's own work. */
export function ScopeFilter({
  value,
  onChange,
}: {
  value: Scope;
  onChange: (value: Scope) => void;
}) {
  return (
    <Field label="Show">
      {(fieldProps) => (
        <Select
          {...fieldProps}
          value={value}
          onChange={(event) => onChange(event.target.value as Scope)}
        >
          <option value="everyone">Everyone&apos;s</option>
          <option value="mine">Mine and assigned to me</option>
        </Select>
      )}
    </Field>
  );
}
