import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, vi } from "vitest";

afterEach(cleanup);

// kosmeo's SearchList sets a 100 ms timer on blur that it never clears
// (kosmeo-ui#41); one left over from a file's last test fires after jsdom
// is gone and fails the run. Let it fire while the window still exists.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 150)));

// jsdom has no matchMedia; the theme provider reads it.
if (!window.matchMedia) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

// jsdom has no scrollIntoView; kosmeo's search lists call it on hover.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = vi.fn();
}
