import { accountHandler } from '../../utils/account-route'
import { productionAccountConfig } from '../../utils/production-account'

export default accountHandler(productionAccountConfig)
