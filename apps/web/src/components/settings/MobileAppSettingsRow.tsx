import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";

export function MobileAppSettingsRow() {
  const gt = useGT();
  return (
    <SettingsRow
      title={gt`LumiCode Mobile`}
      description={gt`Connect your phone directly over Wi-Fi or Tailscale.`}
      control={
        <Button size="sm" variant="outline" render={<Link to="/settings/access" />}>
          <T>Pair phone</T>
        </Button>
      }
    />
  );
}
