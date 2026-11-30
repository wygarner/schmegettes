import { Button, Container, Stack, Text, Title } from "@mantine/core";
import { useCallback, useState } from "react";
import type { SignedIn } from "../lib/account";
import { signedOutNotice } from "../lib/accountFlags";
import { GoldButton } from "./GoldButton";
import { HomeButton } from "./HomeButton";
import { SignInSheet } from "./SignInSheet";
import { DISPLAY, PHONE_BG, SOFT } from "./tokens";

type Tab = "sign-in" | "create";

const LABEL: Record<Tab, string> = { "sign-in": "Sign in", create: "Create account" };

/**
 * Joining a room as a guest: an account, or not (accounts/interaction-design.md, "While joining
 * a room"). The player isn't in the room yet, so signing in can still change who they are.
 */
export function AccountStep({
  code,
  onSignedIn,
  onGuest,
}: {
  code: string;
  onSignedIn: (result: SignedIn, created: boolean) => void;
  onGuest: () => void;
}) {
  const [sheet, setSheet] = useState<Tab | null>(null);
  const [signedOut] = useState(signedOutNotice);
  const [main, other]: [Tab, Tab] = signedOut ? ["sign-in", "create"] : ["create", "sign-in"];
  const close = useCallback(() => setSheet(null), []);

  return (
    <div style={{ minHeight: "100dvh", background: PHONE_BG, color: "#fff" }}>
      <HomeButton floating />
      <Container size="xs" py={48}>
        <Stack>
          <Text size="xs" fw={700} c="#d6a3c8" style={{ letterSpacing: ".14em" }}>
            ROOM {code}
          </Text>
          <Title order={2} ff={DISPLAY} fw={600} fz={34}>
            {signedOut ? "You've been signed out" : "Keep your games"}
          </Title>
          <Text size="sm" c={SOFT}>
            {signedOut
              ? "Sign in to get your games back, or play as a guest."
              : "Your history and stats, on any phone."}
          </Text>
          <GoldButton size="lg" onClick={() => setSheet(main)}>
            {LABEL[main]}
          </GoldButton>
          <Button size="lg" variant="light" onClick={() => setSheet(other)}>
            {LABEL[other]}
          </Button>
          <Button variant="subtle" color="mauve.1" onClick={onGuest}>
            Play as guest
          </Button>
        </Stack>
      </Container>
      <SignInSheet
        joining
        opened={sheet !== null}
        variant={sheet ?? "sign-in"}
        onClose={close}
        onSignedIn={onSignedIn}
      />
    </div>
  );
}
