// ============================================================
// ARQUIVO: services/notificacaoService.js
// DESCRIÇÃO: Calcula manutenções próximas e envia emails
// ============================================================
import Veiculo from '../models/Veiculo.js';
import Usuario from '../models/Usuario.js';
import Notificacao from '../models/Notificacao.js';
import { enviarEmail } from './emailService.js';
import { emailNotificacaoManutencao } from './emailTemplates.js';
import { calcularProximasManutencoes } from '../manutencao-utils.js';

// Estima a data em que o veículo deve atingir o KM da próxima manutenção
// É uma ESTIMATIVA baseada na média mensal de KM informada pelo dono do veículo
export function estimarDataVencimento(veiculo, kmRestantes, dataReferencia = new Date()) {
    const kmMensal = parseInt(veiculo.kmMensal) || 0;

    // Sem média mensal não há como projetar a data: mantém a data de referência
    if (!kmMensal) return new Date(dataReferencia);

    // Converte a média mensal em média diária e projeta quantos dias faltam
    // kmRestantes negativo (manutenção atrasada) gera data no passado, o que é o esperado
    const kmDiaria = kmMensal / 30;
    const diasRestantes = Math.round(kmRestantes / kmDiaria);

    const data = new Date(dataReferencia);
    data.setDate(data.getDate() + diasRestantes);
    return data;
}

// Processa um único veículo: cria as notificações e dispara os emails
// opcoes.forcar = true ignora a deduplicação e reenvia tudo, usado pelo
// script manual (npm run notificar) para testar o e-mail.
// opcoes.diasReenvio controla a REGRA A (reenvio por intervalo).
async function notificarVeiculo(veiculo, opcoes = {}) {
    const { forcar = false, diasReenvio = 7 } = opcoes;
    const proximas = calcularProximasManutencoes(veiculo, new Date());
    const urgentes = proximas.filter(m => m.status !== 'ok');

    for (const manutencao of urgentes) {
        const dono = await Usuario.buscarPorId(veiculo.ownerId);
        if (!dono || !dono.email) continue;

        // Busca a pendente uma única vez: ela serve tanto para bloquear
        // quanto para decidir o reenvio (REGRA A e REGRA B).
        const pendente = await Notificacao.buscarPendentePorTipo({
            usuarioId: dono._id,
            veiculoId: veiculo._id,
            tipo: manutencao.nome
        });

        if (pendente && !forcar) {
            const decisao = Notificacao.deveReenviar(pendente, manutencao.status, { diasReenvio });

            if (!decisao.reenviar) {
                console.log(`   · ${manutencao.nome}: sem reenvio (${decisao.motivo})`);
                continue;
            }

            console.log(`   · ${manutencao.nome}: reenviando (${decisao.motivo})`);
            await Notificacao.registrarEnvio(pendente._id, manutencao.status);
        } else if (!pendente) {
            await Notificacao.criarNotificacao({
                usuarioId: dono._id,
                veiculoId: veiculo._id,
                tipo: manutencao.nome,
                mensagem: `A manutenção ${manutencao.nome} do veículo ${veiculo.apelido || veiculo.modelo} está próxima.`,
                dataVencimento: estimarDataVencimento(veiculo, manutencao.kmRestantes),
                statusNoEnvio: manutencao.status
            });
        } else {
            // forcar = true com pendente existente: só atualiza o registro
            // de envio, sem criar notificação duplicada.
            console.log(`   · ${manutencao.nome}: reenvio forçado`);
            await Notificacao.registrarEnvio(pendente._id, manutencao.status);
        }

        // Preferência do dono: a caixinha "E-mail" na tela do veículo grava
        // notificarEmail no intervalo. Quando false, a notificação no site
        // já foi criada acima e o e-mail é apenas omitido.
        // LIDO DE: manutencao-utils.js (calcularProximasManutencoes).
        if (manutencao.notificarEmail === false) {
            console.log(`· ${manutencao.nome}: e-mail desativado pelo usuário`);
            continue;
        }

        // O email é disparado sem await: a notificação já está salva e o envio
        // pode levar minutos, então não deve travar a verificação dos demais veículos
        // O html vem de emailTemplates.js, o mesmo layout dos e-mails de
        // cadastro e de senha; o texto puro fica como alternativa para
        // clientes que bloqueiam HTML.
        const urlVeiculo = `${process.env.APP_URL || 'https://minhagaragem.net'}/veiculo-detalhes.html?id=${veiculo._id}`;

        enviarEmail({
            para: dono.email,
            assunto: `🔧 Manutenção próxima: ${manutencao.nome}`,
            texto: `Olá ${dono.nome}, a manutenção ${manutencao.nome} do veículo ${veiculo.apelido || veiculo.modelo} está próxima. Acesse ${urlVeiculo} para mais detalhes.`,
            html: emailNotificacaoManutencao({
                nome: dono.nome,
                veiculo,
                manutencao,
                url: urlVeiculo
            })
        }).catch(erro => {
            console.error(`❌ Falha ao enviar email para ${dono.email}:`, erro.message);
        });
    }
}

// Verifica e envia notificações de manutenções próximas
// opcoes.forcar = true reenvia mesmo com notificação pendente (script manual)
// opcoes.diasReenvio define o intervalo da REGRA A (padrão 7 dias)
export async function verificarManutencoesProximas(opcoes = {}) {
    let veiculos;
    try {
        veiculos = await Veiculo.listarTodosAdmin(); // precisa existir esse método
    } catch (erro) {
        console.error('❌ Falha ao listar veículos para notificação:', erro.message);
        return;
    }

    for (const veiculo of veiculos) {
        // Isola cada veículo: um erro aqui não impede a verificação dos demais
        try {
            await notificarVeiculo(veiculo, opcoes);
        } catch (erro) {
            console.error(`❌ Falha ao verificar notificações do veículo ${veiculo._id}:`, erro.message);
        }
    }
}
