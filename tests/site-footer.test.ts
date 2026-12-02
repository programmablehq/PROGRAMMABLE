import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const footerSource = readFileSync(
  new URL("../components/site-footer.tsx", import.meta.url),
  "utf8",
);
const footerStyles = readFileSync(
  new URL("../components/site-footer.module.css", import.meta.url),
  "utf8",
);

describe("Site footer", () => {
  it("keeps the footer frameless", () => {
    expect(footerSource).toContain("data-site-footer");
    expect(footerSource).not.toContain("liquid-glass-surface");
  });

  it("does not prefetch internal footer destinations", () => {
    expect(footerSource.match(/prefetch=\{false\}/gu)).toHaveLength(3);
    expect(footerSource).toMatch(
      /className=\{styles\.brandLink\}[\s\S]{0,100}prefetch=\{false\}/u,
    );
    expect(footerSource).toContain(
      "<Link href={link.href} prefetch={false}>",
    );
  });

  it("links the official Discord from Resources", () => {
    expect(footerSource).toContain(
      'href="https://discord.com/invite/programmable"',
    );
    expect(footerSource).toContain('aria-label="Discord support (opens in a new tab)"');
  });

  it("links Explore, profile, API access and developer guidance", () => {
    expect(footerSource).not.toContain('href: "/developers/modules"');
    expect(footerSource).toContain('href: "/explore"');
    expect(footerSource).toContain('href: "/profile"');
    expect(footerSource).toContain('href: "/developers/api-keys"');
    expect(footerSource).toContain("href: DOCUMENTATION.quickstart");
    expect(footerSource).not.toContain('href: "/developers/hooks"');
    expect(footerSource).not.toContain('href: "/analytics"');
    expect(footerSource).not.toContain('href: "https://dune.com/programmablehq/analytics"');
    expect(footerSource).toContain('href: "/privacy"');
    expect(footerSource).not.toContain('href: "/agents.md"');
  });

  it("stacks evenly aligned link groups on narrow screens", () => {
    expect(footerStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);/s,
    );
    expect(footerStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*?\.column ul\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/s,
    );
    expect(footerStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*?\.brand\s*\{[^}]*justify-content:\s*space-between;/s,
    );
  });
});
