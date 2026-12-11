from pathlib import Path
import shutil
# Runs after patch-inbound-diagnostics.py: asks the main phone for ad messages that reach the QR device empty.
root=Path('/src') if Path('/src/src').exists() else Path('/tmp/contact-evolution-source')
file=root/'src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts'
shutil.copyfile(Path(__file__).parent/'contact-unavailable-resend.cjs',root/'src/utils/contact-unavailable-resend.cjs')
s=file.read_text()
def change(before,after):
 global s
 assert s.count(before)==1,(before[:100],s.count(before))
 s=s.replace(before,after)
change("import { InboundDiagnostics } from '@utils/contact-inbound-diagnostics.cjs';", "import { InboundDiagnostics } from '@utils/contact-inbound-diagnostics.cjs';\nimport { bindUnavailableResend } from '@utils/contact-unavailable-resend.cjs';")
change('    this.contactDiagnostics().bind(this.client);', "    this.contactDiagnostics().bind(this.client);\n    bindUnavailableResend(this.client, { record: (stage: string, key: any, extra: any) => this.contactDiagnostics().record(stage, { key }, extra) });")
file.write_text(s)
print('CONTACT unavailable (ad) message resend patched')
