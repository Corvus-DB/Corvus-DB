import * as vscode from 'vscode';
import type { Client, SFTPWrapper } from "ssh2";
import { readFileSync } from 'fs';
import { SSHConfig, withoutEmptyLists } from '@/model/interface/sshConfig';

class SSH {
    client: Client;
    sftp: SFTPWrapper;
}

class SSHOption {
    withSftp: boolean = false;
}

export class ClientManager {

    private static activeClient: { [key: string]: SSH } = {};

    public static async getSSH(sshConfig: SSHConfig, option: SSHOption = { withSftp: true }): Promise<SSH> {

        const key = `${sshConfig.key}_${sshConfig.host}_${sshConfig.port}_${sshConfig.username}`;
        if (this.activeClient[key]) {
            return this.activeClient[key];
        }
        if (sshConfig.privateKeyPath) {
            sshConfig.privateKey = readFileSync(sshConfig.privateKeyPath)
        }

        const client = new (await import("ssh2")).Client();
        return new Promise((resolve, reject) => {
            client.on('ready', () => {
                if (option.withSftp) {
                    client.sftp((err, sftp) => {
                        if (err) throw err;
                        this.activeClient[key] = { client, sftp };
                        resolve(this.activeClient[key])
                    })
                } else {
                    resolve({ client, sftp: null })
                }

            }).on('error', (err) => {
                this.activeClient[key] = null
                vscode.window.showErrorMessage(err.message)
                reject(err)
            }).on('end', () => {
                this.activeClient[key] = null
            }).connect({ ...sshConfig, algorithms: withoutEmptyLists(sshConfig.algorithms), readyTimeout: 1000 * 10 } as any);
            // https://blog.csdn.net/a351945755/article/details/22661411
        })

    }

}