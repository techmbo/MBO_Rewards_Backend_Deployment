// Never use tunnels or production credentials for local resets.
export function resetTarget(env, args) {
  const target = env.RESET_DATABASE_URL;
  if (env.NODE_ENV !== "test" || !args.includes("--confirm") ||
      typeof target !== "string" ||
      !/^postgres(?:ql)?:\/\/(?:[A-Za-z0-9_.%-]+(?::[A-Za-z0-9_.%~-]+)?@)?127\.0\.0\.1:5432\/mbo_rewards_test$/.test(target)) {
    throw new Error("Reset blocked. Requires test mode, explicit --confirm and a dedicated local RESET_DATABASE_URL.");
  }
  return target;
}
