const factors: Record<string, { unit: string; factor: number }> = {
  count: { unit: "count", factor: 1 },
  requests: { unit: "requests", factor: 1 },
  bytes: { unit: "bytes", factor: 1 },
  KB: { unit: "bytes", factor: 1000 },
  MB: { unit: "bytes", factor: 1e6 },
  GB: { unit: "bytes", factor: 1e9 },
  seconds: { unit: "seconds", factor: 1 },
  milliseconds: { unit: "seconds", factor: 0.001 },
  "requests/second": { unit: "requests/second", factor: 1 },
  "bytes/request": { unit: "bytes/request", factor: 1 },
};
export function estimateCapacity(input: {
  operation: string;
  values: number[];
  units: string[];
}) {
  if (input.values.length !== input.units.length)
    throw new Error("Each value needs a unit.");
  const converted = input.values.map((value, i) => ({
    value: value * factors[input.units[i]].factor,
    unit: factors[input.units[i]].unit,
  }));
  const values = converted.map((x) => x.value),
    units = converted.map((x) => x.unit);
  let value: number, unit: string;
  switch (input.operation) {
    case "add":
    case "subtract":
      if (new Set(units).size !== 1)
        throw new Error("Addition and subtraction require compatible units.");
      value = values
        .slice(1)
        .reduce(
          (a, b) => (input.operation === "add" ? a + b : a - b),
          values[0],
        );
      unit = units[0];
      break;
    case "storage":
      if (
        units.join(",") !== "requests/second,seconds,bytes/request" ||
        values.some((v) => v < 0)
      )
        throw new Error("Use rate, duration, bytes/request in that order.");
      value = values.reduce((a, b) => a * b, 1);
      unit = "bytes";
      break;
    case "concurrency":
      if (
        units.join(",") !== "requests/second,seconds" ||
        values.some((v) => v < 0)
      )
        throw new Error("Use rate and latency in seconds or milliseconds.");
      value = values[0] * values[1];
      unit = "requests";
      break;
    case "multiply":
      value = values.reduce((a, b) => a * b, 1);
      unit = units.join(" × ");
      break;
    case "divide":
      if (values.slice(1).includes(0))
        throw new Error("Cannot divide by zero.");
      value = values.slice(1).reduce((a, b) => a / b, values[0]);
      unit =
        units.every((u) => u === units[0]) && units.length === 2
          ? "ratio"
          : units.join(" / ");
      break;
    default:
      throw new Error("Unknown operation.");
  }
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
    throw new Error("Result exceeds supported precision.");
  return {
    value,
    unit,
    inputs: converted,
    assumptions: [
      "Decimal KB/MB/GB; no inferred replication, retention, headroom or workload assumptions.",
    ],
    ...(input.operation === "storage" ? { decimalGB: value / 1e9 } : {}),
  };
}
