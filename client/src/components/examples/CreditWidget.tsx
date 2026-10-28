import { CreditWidget } from "../CreditWidget";

export default function CreditWidgetExample() {
  return (
    <div className="p-8 flex gap-4">
      <CreditWidget credits={15420} />
      <CreditWidget credits={250} lowBalance={true} />
    </div>
  );
}
