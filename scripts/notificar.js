// ============================================================
// ARQUIVO: scripts/notificar.js
// DESCRIÇÃO: Executa manualmente a verificação de manutenções próximas
// ============================================================
// Este script dispara a mesma rotina que o cron executa todos os dias às
// 08:00 de Brasília, sem precisar esperar o horário agendado.
//
// USO:
//   npm run notificar            → respeita a deduplicação (igual ao cron)
//   npm run notificar -- --forcar → reenvia tudo, mesmo com pendente
//   npm run notificar -- --dias=3 → muda o intervalo da REGRA A
//
// LIGADO A:
//   - src/js/services/notificacaoService.js → verificarManutencoesProximas()
//     é a rotina chamada aqui; ela cria as notificações e dispara os e-mails
//   - src/js/config/database.js → conectarBanco() e desconectarBanco()
//     abrem e fecham a conexão com o MongoDB
//   - src/js/server.js → cron.schedule('0 8 * * *', ...) chama a mesma
//     função no agendamento diário
//   - src/js/models/Notificacao.js → grava as notificações na coleção e
//     decide o reenvio em deveReenviar()
//   - src/js/services/emailService.js → envia os e-mails das notificações
// ============================================================

import 'dotenv/config';
import { conectarBanco, desconectarBanco } from '../src/js/config/database.js';
import { verificarManutencoesProximas } from '../src/js/services/notificacaoService.js';

// Tempo de espera para os e-mails em segundo plano terminarem.
// O envio é fire-and-forget (sem await) dentro do service, então sem essa
// espera o processo encerraria antes do SMTP concluir e o e-mail não sairia.
const ESPERA_ENVIO_MS = 10000;

// Lê --forcar e --dias=N da linha de comando.
// Sem --forcar, o script se comporta como o cron: notificação pendente
// bloqueia o envio até o intervalo ou a piora de status.
function lerOpcoes() {
    const args = process.argv.slice(2);
    const forcar = args.includes('--forcar');
    const diasArg = args.find(a => a.startsWith('--dias='));
    const diasReenvio = diasArg ? Number(diasArg.split('=')[1]) : 7;

    return {
        forcar,
        diasReenvio: Number.isFinite(diasReenvio) && diasReenvio > 0 ? diasReenvio : 7
    };
}

async function executar() {
    const opcoes = lerOpcoes();
    await conectarBanco();

    try {
        console.log(`🔔 Verificando manutenções próximas... (forçar: ${opcoes.forcar ? 'sim' : 'não'}, reenvio a cada ${opcoes.diasReenvio} dias)`);
        await verificarManutencoesProximas(opcoes);
        console.log('✅ Verificação concluída.');

        // Aguarda o envio dos e-mails disparados em segundo plano
        console.log(`⏳ Aguardando ${ESPERA_ENVIO_MS / 1000}s para o envio dos e-mails...`);
        await new Promise(resolve => setTimeout(resolve, ESPERA_ENVIO_MS));
    } finally {
        // Fecha a conexão mesmo se a verificação falhar
        await desconectarBanco();
    }
}

executar()
    .then(() => {
        console.log('🏁 Script finalizado.');
        process.exit(0);
    })
    .catch(erro => {
        console.error('❌ Falha ao executar a verificação:', erro.message);
        process.exit(1);
    });
