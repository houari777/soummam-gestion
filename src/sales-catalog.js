export function normalizeSalesCatalog(rows) {
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  return rows.flatMap(row => {
    const code = String(row?.code || '').trim();
    const name = String(row?.name || '').trim();
    const salePrice = Number(row?.salePrice);
    const key = code.toLocaleLowerCase();
    if (!code || !name || !Number.isFinite(salePrice) || salePrice <= 0 || seen.has(key)) return [];
    seen.add(key);
    return [{
      id: row.id ?? code,
      code,
      barcode: String(row.barcode || '').trim(),
      name,
      format: String(row.format || '').trim(),
      pack: String(row.pack || '').trim(),
      unit: String(row.unit || 'Carton'),
      salePrice
    }];
  });
}

export function findSalesCatalogProduct(rows, value) {
  const term = String(value || '').trim().toLocaleLowerCase();
  if (!term || !Array.isArray(rows)) return null;
  return rows.find(product =>
    product.code.toLocaleLowerCase() === term ||
    (product.barcode && product.barcode.toLocaleLowerCase() === term)
  ) || null;
}

export function prepareCounterSaleLines(lines, catalog) {
  if (!Array.isArray(lines) || !lines.length) {
    throw new Error('Add at least one product to the sale.');
  }
  return lines.map((line, index) => {
    const product = findSalesCatalogProduct(catalog, line.code);
    if (!product) throw new Error('Product on line ' + (index + 1) + ' is not in the synchronized sales catalogue.');
    const quantity = Number(line.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error('Enter a valid quantity for ' + product.name + '.');
    }
    if (!Number.isFinite(product.salePrice) || product.salePrice <= 0) {
      throw new Error('No approved sale price is available for ' + product.name + '.');
    }
    return {
      code: product.code,
      barcode: product.barcode,
      name: product.name,
      quantity,
      price: product.salePrice,
      unit: product.unit
    };
  });
}
