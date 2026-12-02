# Azure デプロイ手順

専用リソースグループに、Web/API と非公開の計算ワーカーを Azure Container Apps で配置します。データは非公開の PostgreSQL Flexible Server、秘密は Key Vault、イメージは Azure Container Registry (ACR) に置きます。**架空データ専用**であり、本番運用向けではありません。

Azure CLI（Bicep、Container Apps コマンド）、Python 3.12、uv が必要です。`az login` でログインし、対象リージョンの容量・費用と、リソース作成、ロール割り当て、ログ読み取りの権限を確認してください。各コマンドはリポジトリのルートにある同じ Bash セッションで実行し、エラーが出たら先に解消してください。

## 初回デプロイ

### 1. 基盤を配置する

```bash
SUBSCRIPTION=YOUR_SUBSCRIPTION_ID
RG=YOUR_NEW_RESOURCE_GROUP
LOCATION=YOUR_AZURE_REGION
az account set --subscription "$SUBSCRIPTION"
OPERATOR_OBJECT_ID=$(az ad signed-in-user show --query id -o tsv)

uv sync --python 3.12 --locked
uv run python -m scripts.azure_parameters --subscription "$SUBSCRIPTION" \
  --location "$LOCATION" --resource-group "$RG" --operator-object-id "$OPERATOR_OBJECT_ID"

az deployment sub what-if --subscription "$SUBSCRIPTION" --location "$LOCATION" \
  --template-file infra/main.bicep --parameters @.azure/private/infra.parameters.json
az deployment sub create --subscription "$SUBSCRIPTION" --location "$LOCATION" \
  --name staff-matching-infra --template-file infra/main.bicep \
  --parameters @.azure/private/infra.parameters.json

az deployment sub show --subscription "$SUBSCRIPTION" --name staff-matching-infra \
  --query properties.outputs.resources.value -o json
```

出力の `registryName`・`registryServer`・`vaultName`・`environmentName`・`appName`・`bootstrapJobName`・`postgresName` を、それぞれ下の変数に設定します。PostgreSQL 拡張の設定を反映するため、**初回のみ**サーバーを再起動します。

```bash
ACR=YOUR_REGISTRY_NAME
REGISTRY_SERVER=YOUR_REGISTRY_SERVER
VAULT=YOUR_VAULT_NAME
ENVIRONMENT=YOUR_CONTAINER_APPS_ENVIRONMENT
APP=YOUR_APP_NAME
SETUP_JOB=YOUR_BOOTSTRAP_JOB_NAME
PG=YOUR_POSTGRES_SERVER

az postgres flexible-server restart --subscription "$SUBSCRIPTION" -g "$RG" -n "$PG"
DOMAIN=$(az containerapp env show --subscription "$SUBSCRIPTION" -g "$RG" -n "$ENVIRONMENT" \
  --query properties.defaultDomain -o tsv)
ORIGIN="https://${APP}.${DOMAIN}"
```

ACR で新しいタグのイメージをビルドします。既存環境の更新でもこのビルドコマンドを使います。

```bash
TAG=$(date -u +%Y%m%dT%H%M%SZ)
IMAGE="${REGISTRY_SERVER}/staff-matching:${TAG}"

az acr build --subscription "$SUBSCRIPTION" --registry "$ACR" \
  --image "staff-matching:${TAG}" --platform linux/amd64 .
```

### 2. 管理ジョブを用意し、DB を初期化する

基盤で割り当てた `AcrPull` と Key Vault の読み取り権限が反映されてから、最初の管理ジョブを配置します。ここではまだ実行しません。

```bash
az deployment group create --subscription "$SUBSCRIPTION" -g "$RG" \
  --name staff-setup-job --template-file infra/workloads.bicep \
  --parameters image="$IMAGE" deployApplication=false

uv run python -m scripts.poc_credentials --prepare-bootstrap \
  --subscription "$SUBSCRIPTION" --resource-group "$RG" --job "$SETUP_JOB" --vault "$VAULT"
uv run python -m scripts.poc_credentials --prepare-worker \
  --subscription "$SUBSCRIPTION" --resource-group "$RG" --job "$SETUP_JOB" --vault "$VAULT"

az deployment group create --subscription "$SUBSCRIPTION" -g "$RG" \
  --name staff-identity-bootstrap --template-file infra/identity-bootstrap.bicep \
  --parameters @.azure/private/identity.parameters.json
az deployment group create --subscription "$SUBSCRIPTION" -g "$RG" \
  --name staff-worker-bootstrap --template-file infra/saas-bootstrap.bicep \
  --parameters @.azure/private/saas.parameters.json
```

ACR の `AcrPull` と Key Vault の秘密の読み取り権限が各マネージド ID に反映されてから、SaaS 初期化ジョブを配置・実行します。ジョブはアカウント、合成データ、スキーマを用意し、件数と実行時権限を確認します。

```bash
az deployment group create --subscription "$SUBSCRIPTION" -g "$RG" \
  --name staff-saas-setup --template-file infra/workloads.bicep \
  --parameters image="$IMAGE" setupSaas=true accountOrigin="$ORIGIN"
uv run python -m scripts.azure_job --subscription "$SUBSCRIPTION" \
  --resource-group "$RG" --name "$SETUP_JOB" --timeout 1800
```

### 3. Web アプリとワーカーを配置する

```bash
az deployment group create --subscription "$SUBSCRIPTION" -g "$RG" \
  --name staff-saas --template-file infra/workloads.bicep \
  --parameters image="$IMAGE" setupSaas=true accountAuthentication=true \
    saasEnabled=true deployWorker=true deployApplication=true accountOrigin="$ORIGIN" \
  --query properties.outputs.appUrl.value -o tsv

curl --fail "$ORIGIN/healthz"
```

出力された HTTPS URL でログインし、求人・人材の一覧を確認します。確認用アカウントで求人を1件選んで計算が完了すれば、非公開ワーカーの動作も確認できます。計算は実行履歴に残ります。`.azure/private/` のパラメータファイルは秘密を含むため、共有・コミットせず、作業完了後は安全な保管先へ移すか削除してください。

## ログインと初期パスワード

`coordinator` は管理企業01の担当者、`coordinator02`～`coordinator10` は管理企業02～10の担当者、`viewer` は管理企業01の閲覧専用です。管理ジョブの秘密を取得する Azure 権限がある運用者は、以下で初期パスワードを表示できます。変更済みのパスワードは取得できません。

```bash
uv run python -m scripts.poc_credentials --subscription "$SUBSCRIPTION" \
  --resource-group "$RG" --job "$SETUP_JOB" --username coordinator
```

出力はログ・チャット等へ貼らないでください。パスキーは登録時の HTTPS ホストにひも付くため、公開先のホスト名を変えた場合は再登録が必要です。

## 既存環境を更新する

既存の `SUBSCRIPTION`、`RG`、`ACR`、`REGISTRY_SERVER`、正規の HTTPS `ORIGIN` を設定し、新しいタグでイメージをビルドします。基盤の再作成、秘密の再生成、初期化ジョブの実行は不要です。

- **アプリのみの更新:** 手順3で Web/API とワーカーを更新します。
- **スキーマ v1 → v2:** バックアップを確認し、新規の計算受付を止め、待機中・実行中の計算がなくなってから API とワーカーを停止します。増分デプロイで `deployWorker=false` を指定しても、既存ワーカーは停止しません。VNet 内の作業環境で、`PGHOST` に既存サーバーの FQDN、`PGSSLROOTCERT` に信頼する CA 証明書のパスを設定し、DB 管理者として[マイグレーション](../db/saas/002_annotations.sql)を適用します。その後、手順3で両方を更新します。

  ```bash
  PGSSLMODE=verify-full psql -X -U staffadmin -d staffmatching \
    --single-transaction --set=ON_ERROR_STOP=1 --file=db/saas/002_annotations.sql
  ```

  データの入れ替えは不要です。v2 適用後は v1 のイメージだけに戻しても動作しません。

停止中も一部リソースに費用がかかります。リソースグループの削除前にはデータとバックアップの保持方針を確認してください。
