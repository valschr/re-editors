import { render, screen } from "@testing-library/preact";
import { expect, test } from "vite-plus/test";
import { Spreadsheet } from "./Spreadsheet.tsx";

test("renders a grid with the requested height", () => {
  render(<Spreadsheet height={300} />);
  const grid = screen.getByRole("grid");
  expect(grid.style.height).toBe("300px");
});
