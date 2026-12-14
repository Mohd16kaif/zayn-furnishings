import {
  handleAdminChallengeBffRequest,
} from "@/lib/adminChallengeBff";
import { createInMemoryRateLimiter } from "@/lib/requestGuards";

const limiter = createInMemoryRateLimiter(30);

export async function POST(request: Request) {
  return handleAdminChallengeBffRequest(request, {
    apiPath: "/admin/auth/totp/recovery",
    limiter,
    mode: "session_with_remaining",
    readCode: true,
  });
}
