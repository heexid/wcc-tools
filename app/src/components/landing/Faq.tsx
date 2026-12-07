"use client";

import { useId, useState } from "react";
import { Icon } from "@/components/ds/Icon";

// Figma LP-D › 07 · FAQ › Questions (231:80799): 640 wide, rows pad 20/0, gap 8, bottom border/default.
// Question Heading/Section + Icon/plus (closed) / Icon/minus (open); answer Text/Body, text/secondary, 560 wide.
// The first question is open, the rest closed. Several can be open at once.

// Copy source: agents/marketings/FAQ.md ("On the landing page"). Pricing stays the last question.
const QUESTIONS: Array<{ q: string; a: string }> = [
  {
    q: "Who is CIR for?",
    a: "Anyone who wants clear invoices and a clear view of what's paid and what's still due, for personal use as a freelancer or independent, or for an organization with a whole team",
  },
  {
    q: "Do I need a team to use it?",
    a: "No, CIR works just as well for one person, and you can invite admins or crew later when someone helps you out",
  },
  {
    q: "How do I get started?",
    a: "Create your workspace in a few minutes with your account and business details, then add your bank account and first package and you're ready to book",
  },
  {
    q: "Can I record a partial payment?",
    a: "Yes, record part of the total as a percentage or a fixed amount, and the booking shows Partially paid until the rest is in",
  },
  {
    q: "Does CIR take payments for me?",
    a: "No, your client pays you the way they already do, by transfer or cash, and you record each payment in CIR as it comes in",
  },
  {
    q: "How much does CIR cost?",
    a: "CIR is free for your first 3 months, after that your bookings and invoices stay view only until you renew",
  },
];

export function Faq() {
  const [open, setOpen] = useState<Set<number>>(() => new Set([0]));
  const base = useId();
  const toggle = (i: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <ul className="mx-auto w-full max-w-[calc(var(--spacing-64)*10)]">
      {QUESTIONS.map(({ q, a }, i) => {
        const isOpen = open.has(i);
        const id = `${base}-${i}`;
        return (
          <li key={q} data-reveal className="border-b border-border-default">
            <h3>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={id}
                onClick={() => toggle(i)}
                className="group/q flex w-full cursor-pointer items-center justify-between gap-16 py-20 text-left text-heading-section text-text-primary outline-none focus-visible:rounded-small focus-visible:ring-2 focus-visible:ring-accent-primary"
              >
                {q}
                <span aria-hidden className="relative size-icon-md shrink-0">
                  {/* plus → minus: the vertical bar rotates flat (one icon, so it can't flash between two) */}
                  <Icon name="minus" className="absolute inset-0 size-icon-md" />
                  <Icon name="minus" className="lp-faq-bar absolute inset-0 size-icon-md" />
                </span>
              </button>
            </h3>
            <div id={id} role="region" aria-label={q} data-open={isOpen || undefined} className="lp-faq-panel">
              <div className="min-h-0 overflow-hidden">
                <p className="max-w-[calc(var(--spacing-64)*8+var(--spacing-48))] pb-20 text-body text-text-secondary">{a}</p>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
