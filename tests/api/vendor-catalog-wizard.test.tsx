// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Upload from "@/app/vendor/dashboard/upload/page";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/navbar/Navbar", () => ({ default: () => null }));
vi.mock("@/components/forms/FileUploadField", () => ({ default: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

async function open(name: string, variant: Record<string, unknown>[]) {
  const save = vi.fn();
  window.history.replaceState({}, "", "/?edit=fixture");
  vi.stubGlobal("fetch", vi.fn(async (url: string, opts?: RequestInit) => {
    if (url === "/api/auth/me") return Response.json({ user: { role: "VENDOR", vendorProfile: { status: "APPROVED" } } });
    if (url === "/api/categories") return Response.json({ categories: [{ id: "cat", name: "Fixture", subcategories: [] }] });
    if (url === "/api/vendor/products?id=fixture") return Response.json({ products: [{ id: "fixture", name, description: "fixture", sku: "LOCAL-STYLE", vendorPrice: 200, mrp: 525, price: 268, categoryId: "cat", images: ["/fixture.png"], variants: variant }] });
    if (url === "/api/products/create") { save(opts); return Response.json({ id: "fixture" }); }
    return Response.json({});
  }));
  render(<Upload />);
  await screen.findByRole("heading", { name: /edit catalog product/i });
  fireEvent.click(screen.getByRole("button", { name: "2 Basic Info" }));
  await screen.findByDisplayValue(name);
  return save;
}

it("uses a sellable pack row, clears field errors, and submits the distinct barcode", async () => {
  const save = await open("Heale No. 05 shampoo", [{ id: "v", sizeLabel: "300 mL", sku: "LOCAL-PACK", barcode: "101910103011", stockQuantity: 7 }]);
  fireEvent.click(screen.getByRole("button", { name: "3 Size / Specs" }));
  expect(screen.getByLabelText("Vendor Base Price")).toHaveProperty("value", "200");
  expect(screen.getByLabelText("MRP")).toHaveProperty("value", "525");
  const basePrice = screen.getByLabelText("Vendor Base Price");
  fireEvent.change(basePrice, { target: { value: "" } });
  expect(screen.getByText("Enter base price and MRP")).toBeTruthy();
  fireEvent.change(basePrice, { target: { value: "200" } });
  fireEvent.click(screen.getByRole("button", { name: "4 Variants" }));
  expect(screen.queryByText("5XL")).toBeNull();
  expect(screen.queryByText(/size \+ colour/i)).toBeNull();
  expect(screen.getByLabelText("Pack size")).toHaveProperty("value", "300 mL");
  expect(screen.getByLabelText("Barcode")).toHaveProperty("value", "101910103011");
  const stock = screen.getByLabelText("Stock");
  fireEvent.change(stock, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "5 Final Submit" }));
  expect(screen.getByText(/row 1.*whole-number stock/i)).toBeTruthy();
  fireEvent.change(stock, { target: { value: "8" } });
  expect(screen.queryByText(/row 1.*whole-number stock/i)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "5 Final Submit" }));
  expect(screen.getByRole("heading", { name: "Final QC Checklist" })).toBeTruthy();
  expect(screen.getByText(/Barcode: 101910103011.*Stock: 8/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Submit Catalog" }));
  const sent = save.mock.calls[0]?.[0] as RequestInit;
  expect(sent.method).toBe("PATCH");
  expect(JSON.parse(String(sent.body)).variants[0]).toMatchObject({ id:"v", sku:"LOCAL-PACK", barcode:"101910103011", stockQuantity:8 });
});

it("retains fashion size and colour rows", async () => {
  await open("Fashion T-shirt", [{ id:"s", sizeLabel:"S", color:"Black", sku:"LOCAL-S", stockQuantity:4 },
    { id:"xl", sizeLabel:"XL", color:"Blue", sku:"LOCAL-XL", stockQuantity:6 }]);
  fireEvent.click(screen.getByRole("button", { name: "4 Variants" }));
  expect(screen.getByRole("button", { name: "5XL" })).toBeTruthy();
  expect(screen.getAllByLabelText("Variant SKU")).toHaveLength(2);
  expect(screen.getByDisplayValue("Blue")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "5 Final Submit" }));
  expect(screen.getByText(/SKU: LOCAL-XL.*Stock: 6/)).toBeTruthy();
});
