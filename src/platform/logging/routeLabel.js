// Only use the server-defined Express template. Raw paths can include tracking
// tokens, and unique 404 paths must not create new Prometheus time series.
export function routeLabel(req) {
  const template = req.route?.path;
  return typeof template === "string" ? template : "unmatched";
}
