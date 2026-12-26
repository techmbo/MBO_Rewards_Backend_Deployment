// Optional attribution links must agree with the authenticated owner. A
// missing link is allowed, but it cannot by itself establish ownership.
export function orderScope(clientId) {
  if (!clientId) throw new Error("Client scope required");
  return {
    clientId,
    AND: [
      { OR: [{ clientAssignmentId: null }, { clientAssignment: { clientId } }] },
      { OR: [{ clickId: null }, { click: { clientAssignment: { clientId } } }] },
    ],
  };
}

export function conversionScope(clientId) {
  const order = orderScope(clientId);
  return {
    OR: [{ clientAssignment: { clientId } }, { order: { clientId } }],
    AND: [
      { OR: [{ clientAssignmentId: null }, { clientAssignment: { clientId } }] },
      { OR: [{ orderId: null }, { order }] },
      { OR: [{ trackingLinkId: null }, { trackingLink: { assignment: { clientId } } }] },
      { OR: [{ clickId: null }, { click: { clientAssignment: { clientId } } }] },
    ],
  };
}

export function financialScope(clientId) {
  return {
    clientId,
    AND: [
      { OR: [{ orderId: null }, { order: orderScope(clientId) }] },
      { OR: [{ conversionId: null }, { conversion: conversionScope(clientId) }] },
    ],
  };
}
