from pathlib import Path
import shutil
root=Path('/src') if Path('/src/src').exists() else Path('/tmp/contact-evolution-source')
file=root/'src/api/integrations/channel/whatsapp/whatsapp.baileys.service.ts'
patch=Path(__file__).parent
shutil.copyfile(patch/'contact-inbound-diagnostics.cjs',root/'src/utils/contact-inbound-diagnostics.cjs')
shutil.copyfile(patch/'contact-guardian-collector.cjs',root/'src/utils/contact-guardian-collector.cjs')
shutil.copyfile(patch/'contact-guardian-recovery.cjs',root/'src/utils/contact-guardian-recovery.cjs')
s=file.read_text()
def change(before,after):
 global s
 assert s.count(before)==1,(before[:100],s.count(before))
 s=s.replace(before,after)
change("import { ContactHistory }", "import { getGuardianCollector } from '@utils/contact-guardian-collector.cjs';\nimport { InboundDiagnostics } from '@utils/contact-inbound-diagnostics.cjs';\nimport { ContactHistory }")
change('  private contactHistoryCoordinator: any;', '''  private contactInboundDiagnostic: any;
  private contactDiagnostics() {
    if (!this.contactInboundDiagnostic) this.contactInboundDiagnostic = new InboundDiagnostics({
      instanceId: this.instanceId,
      enabled: process.env.CONTACT_INBOUND_DIAGNOSTICS === '1',
      ...(process.env.CONTACT_GUARDIAN_MONITOR === '1' ? {
        emit: line => { console.info(line); getGuardianCollector(this.prismaRepository).capture(line); },
        checkOriginal: async key => !!(await this.prismaRepository.message.findFirst({where:{instanceId:this.instanceId,key:{path:['id'],equals:key.id}},select:{id:true}})),
      } : {}),
      ...(process.env.CONTACT_DIAGNOSTIC_HMAC_KEY?.length >= 32 ? {key: process.env.CONTACT_DIAGNOSTIC_HMAC_KEY} : {}),
    });
    return this.contactInboundDiagnostic;
  }
  private contactHistoryCoordinator: any;''')
change("      logger: P({ level: this.logBaileys }),", "      logger: P({ level: this.logBaileys, hooks: {logMethod: (args, method) => { this.contactDiagnostics().loggerRecord(args); method.apply(this, args); }} }),")
# Pino invokes logMethod with its logger as `this`, not the Evolution service.
s=s.replace('hooks: {logMethod: (args, method) => { this.contactDiagnostics().loggerRecord(args); method.apply(this, args); }}', 'hooks: {logMethod: function (args, method) { contactDiagnostic.loggerRecord(args); method.apply(this, args); }}')
change('    const socketConfig: UserFacingSocketConfig = {', '    const contactDiagnostic = this.contactDiagnostics();\n    const socketConfig: UserFacingSocketConfig = {')
change('    this.client = makeWASocket(socketConfig);','    this.client = makeWASocket(socketConfig);\n    this.contactDiagnostics().bind(this.client);')
change('        for (const received of messages) {','        for (const received of messages) {\n          this.contactDiagnostics().record(\'handler_entered\', received);')
change('            this.logger.warn(`Message ignored with messageStubParameters:', "            this.contactDiagnostics().record('filtered', received, {outcome:'decrypt_stub'});\n            this.logger.warn(`Message ignored with messageStubParameters:")
change("          if ((type !== 'notify' && type !== 'append') || editedMessage || !received?.message) {\n            continue;", "          if ((type !== 'notify' && type !== 'append') || editedMessage || !received?.message) {\n            this.contactDiagnostics().record('filtered', received, {outcome: editedMessage ? 'edit_event' : !received?.message ? 'empty_message' : 'event_type'});\n            continue;")
change("where:{instanceId:this.instanceId,key:{path:['id'],equals:received.key.id}},select:{id:true}})) continue;", "where:{instanceId:this.instanceId,key:{path:['id'],equals:received.key.id}},select:{id:true}})) { this.contactDiagnostics().record('duplicate', received, {outcome:'already_saved'}); continue; }")
change('            const msg = await this.prismaRepository.message.create({ data: messageData });', "            const msg = await this.contactDiagnostics().persist(received, () => this.prismaRepository.message.create({ data: messageData }));")
change("          if (this.configService.get<Database>('DATABASE').SAVE_DATA.NEW_MESSAGE) {", "          if (!this.configService.get<Database>('DATABASE').SAVE_DATA.NEW_MESSAGE) this.contactDiagnostics().record('persistence_disabled', received, {outcome:'disabled'});\n          if (this.configService.get<Database>('DATABASE').SAVE_DATA.NEW_MESSAGE) {")
file.write_text(s)
print('CONTACT diagnostic-only instrumentation patched; disabled unless explicitly enabled')
