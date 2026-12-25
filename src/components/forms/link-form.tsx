"use client";

import { useState } from "react";
import { Field } from "@/components/forms/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { QuickLink, QuickLinkDraft } from "@/lib/types";

type LinkFormProps = {
  initialValue?: QuickLink;
  onSubmit: (value: QuickLinkDraft) => void;
  onCancel: () => void;
};

function isWebAddress(value: string) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export function LinkForm({ initialValue, onSubmit, onCancel }: LinkFormProps) {
  const [title, setTitle] = useState(initialValue?.title ?? "");
  const [url, setUrl] = useState(initialValue?.url ?? "");
  const [category, setCategory] = useState(initialValue?.category ?? "");
  // Links saved before they had this choice are shared with everyone.
  const [visibility, setVisibility] = useState<"public" | "private">(
    // Older items have no setting, which means everyone can see them.
    initialValue?.visibility ?? "public",
  );
  const [errors, setErrors] = useState<{
    title?: string;
    url?: string;
    category?: string;
  }>({});

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!title.trim()) {
      setErrors({ title: "A short title makes saved links easier to scan." });
      return;
    }

    if (!isWebAddress(url.trim())) {
      setErrors({ url: "Please enter a full web address, starting with https://" });
      return;
    }

    if (!category.trim()) {
      setErrors({ category: "Add a category so related links stay grouped." });
      return;
    }

    setErrors({});
    onSubmit({
      title: title.trim(),
      url: url.trim(),
      category: category.trim(),
      visibility,
    });
  };

  return (
    <form className="space-y-5" onSubmit={handleSubmit}>
      <Field label="Title" error={errors.title}>
        {(fieldProps) => (
          <Input
            {...fieldProps}
            data-autofocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Sprint board"
          />
        )}
      </Field>

      <Field
        label="URL"
        hint="Include the full address, including https://"
        error={errors.url}
      >
        {(fieldProps) => (
          <Input
            {...fieldProps}
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com"
          />
        )}
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category" error={errors.category}>
          {(fieldProps) => (
            <Input
              {...fieldProps}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="Work, Personal, Learning"
            />
          )}
        </Field>

        <Field label="Privacy">
          {(fieldProps) => (
            <Select
              {...fieldProps}
              value={visibility}
              onChange={(event) => setVisibility(event.target.value as "public" | "private")}
            >
              <option value="public">Public (Workspace)</option>
              <option value="private">Private (Only You)</option>
            </Select>
          )}
        </Field>
      </div>

      <div className="flex justify-end gap-3">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">{initialValue ? "Save changes" : "Save link"}</Button>
      </div>
    </form>
  );
}
