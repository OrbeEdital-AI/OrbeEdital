# Piloto de renovação por Pix e lembrete

Este ramo é apenas uma simulação. Não implantar na versão oficial. Não conecta o lembrete ao provedor de e-mail, não gera QR Code, não altera dados e não adiciona agendamento de produção.

Em ambiente isolado, usar `ORBE_RENEWAL_PILOT=simulation`, `ORBE_RENEWAL_PILOT_USER_ID` (somente a conta aprovada) e `ORBE_RENEWAL_PILOT_EMAIL_HASH` (SHA‑256 do endereço em minúsculas, sem espaços). A simulação recusa produção, usuários diferentes, e-mail não verificado, conta suspensa, papel diferente de proprietário, pagamento Pix não comprovado, recorrência no cartão e plano sem data.

- Em **Planos e assinatura → Simular renovação por Pix**, conferir plano, valor e datas. A vigência simulada é calculada a partir da data atual ou do término vigente, o que for posterior. Não altera a vigência real.
- O simulador de rodadas do e-mail usa a mesma data de vigência do painel em Brasília. Ele prepara uma prévia a três dias de vencer. Rodadas repetidas no mesmo teste reutilizam a mesma chave. Não envia e-mail.
- Executar `pnpm test server/services/renewalPilot.test.ts client/src/pages/portal/subscriptionPeriod.test.tsx`.

Para liberar de verdade, falta validar o checkout e o retorno do Mercado Pago em sandbox, com idempotência persistente e confirmação do pagamento, e implementar a reserva persistente por assinatura/vigência antes de conectar o agendamento à entrega. Avaliar o piloto isolado antes de qualquer ativação para clientes.
