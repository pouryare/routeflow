import { Card } from "@heroui/react";
import type { ReactNode } from "react";

export default function SalesTeamCard({
  shoulder,
  avatars,
  children,
}: {
  shoulder?: ReactNode;
  avatars: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="cradlewrap">
      <div className="cradletop">
        {avatars && <div className="cradle">{avatars}</div>}
        {shoulder && <div className="shoulder">{shoulder}</div>}
      </div>
      <div className="cradlebody">{children}</div>
    </Card>
  );
}
