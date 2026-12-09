# Geração noturna: recuperação proposta

Em 9/12/2026, as cinco execuções mais recentes listadas falharam. O
[registro de 8/12](https://github.com/Kronos1027/StudyMoon/actions/runs/48122147051)
mostra três tentativas do primeiro POST vencendo o limite de 55 s sem receber
resposta. Isso confirma o sintoma; não identifica qual provedor ou chamada ao
banco consumiu o tempo.

- Distribuir um único prazo de 42 s entre os provedores de IA e as consultas do lote e
  interromper tentativas novas após o prazo.
- Retornar falha explícita para leituras indisponíveis e falhas de geração,
  verificação ou gravação. Contar só as questões cuja inserção foi aceita.
- Usar POSTs menores e não repetir automaticamente uma chamada de escrita
  que pode ter concluído parcialmente. Mostrar no resumo contagens e códigos,
  sem respostas completas dos provedores.
- O teste do gerador usa dados sintéticos, sem chamar IA paga ou tocar em
  dados de alunos. O aceite final exige uma execução com credenciais **de
  homologação**, medindo duração e conferindo os registros gravados. Antes
  disso, não considerar a rotina de produção recuperada.
