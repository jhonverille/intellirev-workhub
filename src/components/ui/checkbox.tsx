"use client";

import type { InputHTMLAttributes } from "react";

export function Checkbox({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="checkbox"
      className={`h-5 w-5 cursor-pointer ${className}`}
      {...props}
    />
  );
}
