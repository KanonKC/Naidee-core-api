/** Rows of a CSV file: quoted fields, doubled quotes, CRLF and a leading BOM. Blank lines are dropped. */
export function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = "";
    let quoted = false;

    const endRow = () => {
        row.push(field);
        if (row.some((value) => value !== "")) rows.push(row);
        row = [];
        field = "";
    };

    const input = text.replace(/^\uFEFF/, "");
    for (let i = 0; i < input.length; i++) {
        const char = input[i];
        if (quoted) {
            if (char !== '"') field += char;
            else if (input[i + 1] === '"') field += input[++i];
            else quoted = false;
        } else if (char === '"') quoted = true;
        else if (char === ",") {
            row.push(field);
            field = "";
        } else if (char === "\n") endRow();
        else if (char !== "\r") field += char;
    }
    endRow();
    return rows;
}

/** Starts with a BOM so Excel reads Thai text as UTF-8. */
export function toCsv(rows: unknown[][]): string {
    const cell = (value: unknown) => {
        const text = String(value);
        return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    return `\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
