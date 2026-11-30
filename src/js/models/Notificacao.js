// Importa a função que retorna a instância do banco de dados conectado
import { getBanco } from '../config/database.js';

// Importa ObjectId do MongoDB para manipular IDs
// MongoDB usa ObjectId (12 bytes) ao invés de números sequenciais
import { ObjectId } from 'mongodb';

const COLECAO = 'notificacoes';

class Notificacao {
    // Cria uma notificação
    // ultimoEnvioEm e statusNoEnvio são gravados já na criação porque a
    // criação sempre dispara um e-mail em seguida (ver notificacaoService.js).
    // LIDOS POR: deveReenviar(), que decide o reenvio nos dias seguintes.
    static async criarNotificacao({ usuarioId, veiculoId, tipo, mensagem, dataVencimento, statusNoEnvio = null }) {
        const db = getBanco();
        return await db.collection(COLECAO).insertOne({ // retorna as infos de db na COLECAO
            usuarioId: new ObjectId(usuarioId),
            veiculoId: new ObjectId(veiculoId),
            tipo,
            mensagem,
            dataVencimento,
            status: 'pendente',
            criadaEm: new Date(),
            ultimoEnvioEm: new Date(),
            statusNoEnvio: statusNoEnvio
        });
    }

    // ========================================================
    // MÉTODO: deveReenviar(notificacao, statusAtual, opcoes)
    // PROPÓSITO: Decide se uma notificação já pendente deve gerar novo
    // e-mail. Antes, a pendência bloqueava o envio para sempre: quem
    // ignorava o primeiro e-mail nunca mais era lembrado.
    // REGRA A (intervalo): reenvia quando passaram diasReenvio dias desde
    //   o último envio.
    // REGRA B (piora de status): reenvia quando o status atual é mais
    //   grave que o status do último envio (alerta < urgente < atrasada),
    //   mesmo dentro do intervalo.
    // PARÂMETROS:
    //   notificacao -> documento da coleção notificacoes
    //   statusAtual -> status recalculado agora ('alerta'|'urgente'|'atrasada')
    //   opcoes.diasReenvio -> intervalo em dias (padrão 7)
    //   opcoes.agora -> data de referência, para teste
    // RETORNO: { reenviar: boolean, motivo: string }
    // LIDO POR: services/notificacaoService.js em notificarVeiculo()
    // ========================================================
    static deveReenviar(notificacao, statusAtual, { diasReenvio = 7, agora = new Date() } = {}) {
        const PESO = { alerta: 1, urgente: 2, atrasada: 3 };

        // Notificação antiga, criada antes deste campo existir: trata como
        // nunca enviada, para o usuário voltar a receber lembrete.
        if (!notificacao.ultimoEnvioEm) {
            return { reenviar: true, motivo: 'sem registro de envio anterior' };
        }

        // REGRA B: piorou de status
        const pesoAtual = PESO[statusAtual] || 0;
        const pesoAnterior = PESO[notificacao.statusNoEnvio] || 0;

        if (pesoAtual > pesoAnterior) {
            return {
                reenviar: true,
                motivo: `status piorou de ${notificacao.statusNoEnvio || 'nenhum'} para ${statusAtual}`
            };
        }

        // REGRA A: passou o intervalo
        const dias = (agora.getTime() - new Date(notificacao.ultimoEnvioEm).getTime()) / 86400000;

        if (dias >= diasReenvio) {
            return { reenviar: true, motivo: `${Math.floor(dias)} dias desde o último envio` };
        }

        return { reenviar: false, motivo: `enviado há ${Math.floor(dias)} dia(s), sem piora de status` };
    }

    // Registra que um novo e-mail foi enviado para a notificação pendente.
    // Chamado por notificacaoService.js depois de decidir o reenvio.
    static async registrarEnvio(id, statusNoEnvio) {
        const db = getBanco();
        return await db.collection(COLECAO).updateOne(
            { _id: new ObjectId(id) },
            { $set: { ultimoEnvioEm: new Date(), statusNoEnvio } }
        );
    }

    // Busca a notificação pendente de um veículo para um tipo de manutenção
    static async buscarPendentePorTipo({ usuarioId, veiculoId, tipo }) {
        const db = getBanco();
        return await db.collection(COLECAO).findOne({
            usuarioId: new ObjectId(usuarioId),
            veiculoId: new ObjectId(veiculoId),
            tipo,
            status: 'pendente'
        });
    }

    // Verifica se já existe notificação pendente para o mesmo veículo e tipo
    static async existePendente({ usuarioId, veiculoId, tipo }) {
        const db = getBanco();
        const encontrada = await db.collection(COLECAO).findOne({
            usuarioId: new ObjectId(usuarioId),
            veiculoId: new ObjectId(veiculoId),
            tipo,
            status: 'pendente'
        });
        return Boolean(encontrada);
    }

    // Busca uma notificação pelo ID
    static async buscarPorId(id) {
        const db = getBanco();
        return await db.collection(COLECAO).findOne({ _id: new ObjectId(id) });
    }

    // Conclui todas as notificações pendentes de um veículo para um tipo de manutenção.
    // Chamado quando uma manutenção é registrada: a pendência deixou de existir,
    // então a notificação não pode continuar contando no badge do header.
    static async concluirPorTipo({ veiculoId, tipo }) {
        const db = getBanco();
        return await db.collection(COLECAO).updateMany(
            { veiculoId: new ObjectId(veiculoId), tipo, status: 'pendente' },
            { $set: { status: 'concluida', concluidaEm: new Date() } }
        );
    }

    // Lista notificações pendentes de um usuário
    // Ignora notificações de veículos já excluídos, que não têm mais para onde levar
    static async listarPendentes(usuarioId) {
        const db = getBanco();
        const pendentes = await db.collection(COLECAO)
            .find({ usuarioId: new ObjectId(usuarioId), status: 'pendente' })
            .toArray();

        if (pendentes.length === 0) return pendentes;

        // Busca em uma única consulta quais veículos ainda existem
        const idsVeiculos = pendentes.map(n => n.veiculoId);
        const existentes = await db.collection('veiculos')
            .find({ _id: { $in: idsVeiculos } })
            .project({ _id: 1 })
            .toArray();

        const idsExistentes = new Set(existentes.map(v => String(v._id)));
        return pendentes.filter(n => idsExistentes.has(String(n.veiculoId)));
    }

    // Marca como concluída
    static async marcarComoConcluida(id) {
        const db = getBanco();
        return await db.collection(COLECAO).updateOne(
            { _id: new ObjectId(id) },
            { $set: { status: 'concluida', concluidaEm: new Date() } }
        );
    }

    // Adia uma notificação: mantém o status pendente e move a data de vencimento
    // (antes gravava status 'adiada', que sumia da listagem de pendentes)
    static async adiarNotificacao(id, novaData) {
        const db = getBanco();
        return await db.collection(COLECAO).updateOne(
            { _id: new ObjectId(id) },
            { $set: { dataVencimento: novaData } }
        );
    }
}

export default Notificacao;
