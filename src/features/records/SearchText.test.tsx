import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SearchText } from "./SearchText";

it("highlights literal text, preserving casing and escaping markup", () => {
  const html = renderToStaticMarkup(
    <SearchText text="C++ & c++ <script>" query="c++" />,
  );
  expect(html).toBe("<mark>C++</mark> &amp; <mark>c++</mark> &lt;script&gt;");
});
