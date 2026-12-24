// 分发单测的样本包含积分包、月付、年付及多种合成商户。
// 仅在这组测试的独立 Node 进程里加载对应目录，保留生成项目的安装和启停状态。
// 产品实例测试、CLI、开发服务器和发布构建均使用产品自身的配置。
import { product } from '../src/product.ts'
delete product.lifetime
delete product.paymentChannels
delete product.externalApp
delete product.emailOtp
delete product.selfServiceDeletion
