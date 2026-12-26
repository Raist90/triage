import { expect, test } from "bun:test";
import { render, screen, within } from "@testing-library/react";
import { Markdown } from "./Markdown";

test("keeps the dimensions of a linked HTML image", () => {
  render(
    <Markdown>
      {
        '<a href="https://example.com"><img src="https://example.com/badge.png" alt="Open in Tembo" width="130" height="28"></a>'
      }
    </Markdown>,
  );

  const image = within(screen.getByRole("link")).getByRole("img", {
    name: "Open in Tembo",
  });
  expect(image.getAttribute("width")).toBe("130");
  expect(image.getAttribute("height")).toBe("28");
});
